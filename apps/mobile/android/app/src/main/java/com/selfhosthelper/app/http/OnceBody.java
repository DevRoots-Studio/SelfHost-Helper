package com.selfhosthelper.app.http;

import java.io.IOException;
import okhttp3.MediaType;
import okhttp3.RequestBody;
import okio.BufferedSink;

/**
 * A body that is sent at most once. OkHttp otherwise resends a request when a pooled connection
 * dies under it, which must not happen to a refresh token or a deploy.
 */
final class OnceBody extends RequestBody {

    private final byte[] bytes;
    private final MediaType type;

    OnceBody(byte[] bytes, String contentType) {
        this.bytes = bytes;
        this.type = contentType == null ? null : MediaType.parse(contentType);
    }

    @Override
    public MediaType contentType() {
        return type;
    }

    @Override
    public long contentLength() {
        return bytes.length;
    }

    @Override
    public boolean isOneShot() {
        return true;
    }

    @Override
    public void writeTo(BufferedSink sink) throws IOException {
        sink.write(bytes);
    }
}
