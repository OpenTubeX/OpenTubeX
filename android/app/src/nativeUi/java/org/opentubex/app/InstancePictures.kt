package org.opentubex.app

import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import okhttp3.Interceptor
import okhttp3.Response
import org.json.JSONObject
import org.opentubex.app.core.Core

/** Sends the password of a private Invidious server with requests for its pictures, on every redirect to that server only. */
internal object InstancePictures : Interceptor {
    @Volatile private var authorization: HomeWidgets.Authorization? = null

    fun start() {
        Core.scope.launch {
            Core.slice<JsonObject?>("shell.instanceAuthorization").collect { authorization = HomeWidgets.Authorization.fromJson(it?.let { JSONObject(it.toString()) }) }
        }
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val sent = authorization?.takeIf { it.appliesTo(request.url) } ?: return chain.proceed(request)
        return chain.proceed(request.newBuilder().header("Authorization", sent.value).build())
    }
}
