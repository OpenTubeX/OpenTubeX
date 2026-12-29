package org.opentubex.app.shell.bars

import org.opentubex.app.core.Core
import org.opentubex.app.shell.NoInput

/** Refreshes the feed that the subscriptions open to, without opening them. */
internal fun refreshSubscriptions() = Core.launch("shell.refreshSubscriptions", NoInput())
