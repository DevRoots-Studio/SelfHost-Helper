package com.selfhosthelper.app.http;

import android.annotation.SuppressLint;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Base64;
import javax.net.ssl.X509TrustManager;

/**
 * Trusts exactly one public key: the one in the invite (ADR-0010). The engine's certificate is
 * self-signed, so there is no chain to check, and the handshake fails before anything is sent to
 * a server with another key.
 */
@SuppressLint("CustomX509TrustManager")
final class PinnedTrustManager implements X509TrustManager {

    private final String fingerprint;

    PinnedTrustManager(String fingerprint) {
        this.fingerprint = fingerprint;
    }

    @Override
    public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        if (chain == null || chain.length == 0) throw new CertificateException("No certificate");
        String actual = fingerprintOf(chain[0]);
        if (!MessageDigest.isEqual(actual.getBytes(), fingerprint.getBytes())) {
            throw new PinMismatchException(fingerprint, actual);
        }
    }

    @Override
    public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        throw new CertificateException("This app is never a server");
    }

    @Override
    public X509Certificate[] getAcceptedIssuers() {
        return new X509Certificate[0];
    }

    /** {@code SHA256:} and the base64 SHA-256 of the DER public key, as engines report it. */
    static String fingerprintOf(X509Certificate certificate) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate.getPublicKey().getEncoded());
            return "SHA256:" + Base64.getEncoder().encodeToString(digest);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error); // every Android has SHA-256
        }
    }
}
