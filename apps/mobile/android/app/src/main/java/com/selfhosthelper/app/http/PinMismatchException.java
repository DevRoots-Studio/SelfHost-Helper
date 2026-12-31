package com.selfhosthelper.app.http;

import java.security.cert.CertificateException;

/** The engine presented a different key than the one pinned: never send it anything. */
public class PinMismatchException extends CertificateException {

    public PinMismatchException(String expected, String actual) {
        super("Expected the key " + expected + " but got " + actual);
    }
}
