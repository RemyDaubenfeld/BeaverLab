"""Commandes reçues pendant un run : arrêter UN modèle (en cours ou en attente) sans arrêter le benchmark.

La WebUI écrit une ligne JSON par commande sur l'entrée standard du script (--control-stdin) :
    {"stop": "qwen3:8b", "action": "cancel"}
`action` : « cancel » (abandonné) ou « pause » (tests restants notés par la WebUI, à reprendre plus tard) ; pour le
script c'est la même chose, il ne fait que la répéter dans l'événement `model_stopped`.

Un fil lit l'entrée standard. Le modèle visé est en cours : un signal réveille le fil principal, qui attend le plus
souvent une réponse du moteur (lecture d'un long prompt, juge sur le CPU : des dizaines de secondes sans rien
recevoir), et ModelStopped remonte jusqu'à la boucle des modèles. La connexion se ferme : le moteur arrête de générer.
"""

import json
import os
import signal
import threading
from contextlib import contextmanager


class ModelStopped(BaseException):
    """BaseException, comme KeyboardInterrupt : les `except Exception` des tests (moteur planté, juge illisible…)
    ne doivent pas la prendre pour un test en erreur et passer au suivant."""


class RunControl:
    def __init__(self):
        self.stops: dict[str, str] = {}  # modèle → « cancel » | « pause »
        self.current: str | None = None
        self._interruptible = False

    def listen(self) -> None:
        if hasattr(signal, "SIGUSR1"):  # absent sous Windows : l'arrêt attend alors la fin du test en cours
            signal.signal(signal.SIGUSR1, self._on_signal)
        threading.Thread(target=self._read_commands, daemon=True).start()

    def _read_commands(self) -> None:
        # os.read et non sys.stdin : un fil bloqué dans sys.stdin fait planter Python à la sortie (verrou du tampon)
        rest = b""
        while True:
            try:
                data = os.read(0, 65536)
            except OSError:
                return
            if not data:
                return
            *lines, rest = (rest + data).split(b"\n")
            for line in lines:
                try:
                    command = json.loads(line)
                    self.stop(command["stop"], command.get("action", "cancel"))
                except (ValueError, KeyError, TypeError):
                    continue  # ligne illisible : ignorée, le run continue

    def stop(self, model: str, action: str) -> None:
        self.stops[model] = action
        if model == self.current and hasattr(signal, "SIGUSR1"):
            signal.pthread_kill(threading.main_thread().ident, signal.SIGUSR1)

    def _on_signal(self, *_) -> None:
        if self._interruptible:
            self.check()

    def check(self) -> None:
        if self.current in self.stops:
            self._interruptible = False
            raise ModelStopped

    @contextmanager
    def interruptible(self):
        """Autour des appels au moteur SEULEMENT : couper pendant l'écriture du fichier du run le laisserait
        illisible. Vérifie aussi à l'entrée : commande arrivée entre deux tests."""
        self._interruptible = True  # avant check() : une commande entre les deux ne doit pas se perdre
        try:
            self.check()
            yield
        finally:
            self._interruptible = False


CONTROL = RunControl()
