package com.selfhosthelper.app.storage;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.InvalidKeyException;
import java.security.KeyStore;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Text in a file only this app on this phone can read: sealed with an AES key that lives in the
 * Android Keystore and can't be taken out of it. Writes are atomic.
 */
final class SealedFile {

    /** What was sealed can't be opened anymore: its key is gone, or the file was damaged. */
    static final class Lost extends Exception {

        Lost(Throwable cause) {
            super(cause);
        }
    }

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final AtomicFile file;
    private final String keyAlias;

    SealedFile(File file, String keyAlias) {
        this.file = new AtomicFile(file);
        this.keyAlias = keyAlias;
    }

    /** Null when nothing was written yet. */
    String read() throws IOException, GeneralSecurityException, Lost {
        byte[] sealed;
        try {
            sealed = file.readFully();
        } catch (FileNotFoundException none) {
            return null;
        }
        KeyStore store = keystore();
        if (!store.containsAlias(keyAlias)) throw new Lost(null);
        if (sealed.length <= IV_BYTES) throw new Lost(null);
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(
                Cipher.DECRYPT_MODE,
                (SecretKey) store.getKey(keyAlias, null),
                new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES)
            );
            byte[] plain = cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (AEADBadTagException | InvalidKeyException error) {
            throw new Lost(error);
        }
    }

    void write(String text) throws IOException, GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        ByteArrayOutputStream sealed = new ByteArrayOutputStream();
        sealed.write(cipher.getIV());
        sealed.write(cipher.doFinal(text.getBytes(StandardCharsets.UTF_8)));
        FileOutputStream out = file.startWrite();
        try {
            out.write(sealed.toByteArray());
            file.finishWrite(out);
        } catch (IOException error) {
            file.failWrite(out);
            throw error;
        }
    }

    /** Forget what can't be opened. */
    void delete() {
        file.delete();
    }

    private SecretKey key() throws IOException, GeneralSecurityException {
        KeyStore store = keystore();
        if (store.containsAlias(keyAlias)) return (SecretKey) store.getKey(keyAlias, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    private static KeyStore keystore() throws IOException, GeneralSecurityException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        return store;
    }
}
