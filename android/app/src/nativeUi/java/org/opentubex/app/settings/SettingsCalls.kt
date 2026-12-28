package org.opentubex.app.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import android.provider.Settings.Global
import androidx.compose.runtime.remember
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException

/** Calls the core for its effect only. */
internal suspend inline fun <reified Input> tell(method: String, input: Input) {
    Core.call<Input, JsonElement>(method, input)
}

internal suspend fun tell(method: String) {
    Core.callRaw(method)
}

/** What a method of the core returns for an input, or null while it runs and when it fails. */
@Composable
internal inline fun <reified Input, reified Result : Any> rememberCall(method: String, input: Input): State<Result?> = produceState<Result?>(null, method, input) {
    value = try {
        Core.call<Input, Result?>(method, input)
    } catch (error: CoreException) {
        null
    }
}

/** Whether the user asked the system for fewer animations. */
@Composable
internal fun rememberSystemReducedMotion(): Boolean {
    val resolver = LocalContext.current.contentResolver
    return remember(resolver) { Global.getFloat(resolver, Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
}
