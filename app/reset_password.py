"""docker compose exec dad python -m app.reset_password"""
import getpass

from . import main

main.db = main.connect()
pw = getpass.getpass("Nowy PIN, 4 cyfry / New PIN, 4 digits: ")
if not main.PIN.fullmatch(pw):
    raise SystemExit("PIN musi mieć 4 cyfry. / The PIN must have 4 digits.")
if pw != getpass.getpass("Powtórz / Repeat: "):
    raise SystemExit("PIN-y są różne. / The PINs don't match.")
main.set_meta("password", main.hash_password(pw))
main.set_meta("pin", 1)
main.set_meta("login_fails", 0)
main.set_meta("login_until", 0)
main.db.execute("DELETE FROM logins")
print("PIN zmieniony, wszystkie urządzenia wylogowane. / PIN changed, all devices logged out.")
