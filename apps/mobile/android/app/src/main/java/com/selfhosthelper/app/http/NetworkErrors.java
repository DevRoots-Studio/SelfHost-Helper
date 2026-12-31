package com.selfhosthelper.app.http;

import java.io.IOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Deque;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLPeerUnverifiedException;

/** Names a failure the way Node does, so the shared broker tells them apart on every platform. */
final class NetworkErrors {

    private NetworkErrors() {}

    static String codeOf(IOException error) {
        // A name can have several addresses, and OkHttp reports only one attempt's failure, with the
        // others attached. A refused certificate is the answer whichever attempt met it.
        if (anyCause(error, PinMismatchException.class::isInstance)) return "PIN_MISMATCH";
        if (anyCause(error, NetworkErrors::isCertificateRefusal)) return "CERT_INVALID";
        if (error instanceof LocalNetwork.Blocked blocked) return blocked.code;
        if (error instanceof SSLException) return "ECONNRESET";
        if (error instanceof UnknownHostException) return "ENOTFOUND";
        if (error instanceof SocketTimeoutException) return "ETIMEDOUT";
        if (error instanceof NoRouteToHostException) return "EHOSTUNREACH";
        if (error instanceof ConnectException) {
            String message = String.valueOf(error.getMessage());
            for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) message += cause.getMessage();
            if (message.contains("ENETUNREACH")) return "ENETUNREACH";
            if (message.contains("EHOSTUNREACH")) return "EHOSTUNREACH";
            if (message.contains("ETIMEDOUT")) return "ETIMEDOUT";
            return "ECONNREFUSED";
        }
        return "ECONNRESET";
    }

    private static boolean isCertificateRefusal(Throwable error) {
        return (
            error instanceof CertificateException ||
            error instanceof CertPathValidatorException ||
            error instanceof SSLPeerUnverifiedException
        );
    }

    /** Whether the error, what caused it, or another attempt attached to it is what's looked for. */
    private static boolean anyCause(Throwable error, Predicate<Throwable> wanted) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Deque<Throwable> left = new ArrayDeque<>(List.of(error));
        while (!left.isEmpty()) {
            Throwable next = left.pop();
            if (!seen.add(next)) continue;
            if (wanted.test(next)) return true;
            if (next.getCause() != null) left.push(next.getCause());
            for (Throwable other : next.getSuppressed()) left.push(other);
        }
        return false;
    }
}
