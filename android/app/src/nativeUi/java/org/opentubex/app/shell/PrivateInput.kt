package org.opentubex.app.shell

import android.view.inputmethod.EditorInfo
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import org.opentubex.app.shell.tabs.TabStore

@OptIn(ExperimentalComposeUiApi::class)
private val privateInTabs = PlatformTextInputInterceptor { request, next ->
    next.startInputMethod { attributes ->
        request.createInputConnection(attributes).also {
            if (TabStore.active?.isIncognito == true) attributes.imeOptions = attributes.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        }
    }
}

/** While an incognito tab shows, asks the keyboard not to learn from what is typed in any field of the app, like browsers do. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun PrivateInput(content: @Composable () -> Unit) = InterceptPlatformTextInput(privateInTabs, content)
