package org.opentubex.app.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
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

/** For what only reads: asks the next page of the core when this one ends before it answers. */
internal suspend fun <Result> untilAnswered(read: suspend () -> Result): Result {
    while (true) {
        try {
            return read()
        } catch (error: CoreException) {
            if (!error.isRestart) throw error
        }
    }
}

/** What a method of the core returns for an input, or null while it runs and when it fails. It must only read. */
@Composable
internal inline fun <reified Input, reified Result : Any> rememberCall(method: String, input: Input): State<Result?> = key(method, input) {
    produceState<Result?>(null) {
        value = try {
            untilAnswered { Core.call<Input, Result?>(method, input) }
        } catch (error: CoreException) {
            null
        }
    }
}
