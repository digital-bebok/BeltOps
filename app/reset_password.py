"""docker compose exec dad python -m app.reset_password"""
import getpass

from . import main

main.db = main.connect()
pw = getpass.getpass("Nowy PIN (4 cyfry): ")
if not main.PIN.fullmatch(pw):
    raise SystemExit("PIN musi mieć 4 cyfry.")
if pw != getpass.getpass("Powtórz: "):
    raise SystemExit("PIN-y są różne.")
main.set_meta("password", main.hash_password(pw))
main.set_meta("pin", 1)
main.set_meta("login_fails", 0)
main.set_meta("login_until", 0)
main.db.execute("DELETE FROM logins")
print("PIN zmieniony. Wszystkie urządzenia zostały wylogowane.")
