import base64
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from app.config import settings

def _get_fernet_key() -> bytes:
    # Derive a key from settings.ENCRYPTION_KEY to ensure it's a valid Fernet key
    salt = b"vaultflow_salt_constant"
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=100000,
    )
    key = base64.urlsafe_b64encode(kdf.derive(settings.ENCRYPTION_KEY.encode()))
    return key

def encrypt_credential(plain_text: str) -> str:
    if not plain_text:
        return ""
    key = _get_fernet_key()
    f = Fernet(key)
    return f.encrypt(plain_text.encode()).decode()

def decrypt_credential(cipher_text: str) -> str:
    if not cipher_text:
        return ""
    key = _get_fernet_key()
    f = Fernet(key)
    return f.decrypt(cipher_text.encode()).decode()
