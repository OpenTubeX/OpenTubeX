import { supportsYtDlp } from '../helpers/ytDlpCapabilities'
import { defineAsyncComponent, h } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { getFixedInternalRouteTitle } from '../../internalRoutes'

// Loaded lazily to keep the startup bundle small, most notably the Watch view
// pulls in shaka-player and googlevideo.
// The tab system renders route components directly via `resolveRouteComponent`
// instead of `RouterView` resolving them during navigation, so they must be
// wrapped in `defineAsyncComponent` rather than passing the raw import function
// to `component`.
const AsyncRouteLoadingIndicator = {
  render: () => h('span', {
    hidden: true,
    'data-tab-loading-indicator': ''
  })
}
const routePreloaders = new WeakMap()

function createAsyncRoute(loader) {
  // Preloads and mounts share one request. A failed one is not kept, so the
  // next attempt loads again.
  let request = null
  const load = () => {
    request ??= loader().catch((error) => {
      request = null
      throw error
    })
    return request
  }
  const component = defineAsyncComponent({
    loader: load,
    loadingComponent: AsyncRouteLoadingIndicator,
    delay: 0
  })
  // Resolving the wrapper itself lets later mounts render the view in the same
  // frame instead of a placeholder first, which a view transition would
  // capture. Vue keeps a rejected request of its own, so it only runs after a
  // successful load.
  routePreloaders.set(component, () => load()
    .then(() => component.__asyncLoader?.())
    .then(() => undefined))
  return component
}

const Subscriptions = createAsyncRoute(() => import('../views/Subscriptions/Subscriptions.vue'))
const Home = createAsyncRoute(() => import('../views/Home/Home.vue'))
const SubscribedChannels = createAsyncRoute(() => import('../views/SubscribedChannels/SubscribedChannels.vue'))
const Trending = createAsyncRoute(() => import('../views/Trending/Trending.vue'))
const Popular = createAsyncRoute(() => import('../views/Popular/Popular.vue'))
// Your Playlists only shows playlist cards, which load lazily as well. Loading
// them with the view renders them in its first frame instead of a frame after
// their own request. The view still opens if they fail. Their async wrapper
// keeps a failed request, so it only loads once the card code is here and
// cannot fail; the cards then load it again themselves.
const UserPlaylists = createAsyncRoute(() => Promise.all([
  import('../views/UserPlaylists/UserPlaylists.vue'),
  import('../components/FtListPlaylist/FtListPlaylist.vue')
    .then(() => import('../components/FtListLazyWrapper/lazyListComponents'))
    .then(({ FtListPlaylist }) => FtListPlaylist.__asyncLoader())
    .catch(() => {})
]).then(([view]) => view))
const History = createAsyncRoute(() => import('../views/History/History.vue'))
const SearchPage = createAsyncRoute(() => import('../views/SearchPage/SearchPage.vue'))
const Playlist = createAsyncRoute(() => import('../views/Playlist/Playlist.vue'))
const Channel = createAsyncRoute(() => import('../views/Channel/Channel.vue'))
const Watch = createAsyncRoute(() => import('../views/Watch/Watch.vue'))
const ExternalMedia = createAsyncRoute(() => import('../views/ExternalMedia/ExternalMedia.vue'))
const ExternalChannel = createAsyncRoute(() => import('../views/ExternalChannel/ExternalChannel.vue'))
const ExternalPlaylist = createAsyncRoute(() => import('../views/ExternalPlaylist/ExternalPlaylist.vue'))
const ExternalCategory = createAsyncRoute(() => import('../views/ExternalCategory/ExternalCategory.vue'))
const TwitchPage = createAsyncRoute(() => import('../views/TwitchPage/TwitchPage.vue'))
const Hashtag = createAsyncRoute(() => import('../views/Hashtag/Hashtag.vue'))
const Post = createAsyncRoute(() => import('../views/Post.vue'))

let settingsWindowRequest = null
const loadSettingsWindow = () => {
  settingsWindowRequest ??= import('../views/Settings/Settings.vue').catch((error) => {
    settingsWindowRequest = null
    throw error
  })
  return settingsWindowRequest
}

export const SettingsWindow = defineAsyncComponent(loadSettingsWindow)
const Stats = createAsyncRoute(() => import('../views/Stats/Stats.vue'))
const RemovedVideos = createAsyncRoute(() => import('../views/RemovedVideos/RemovedVideos.vue'))
const TimestampNotes = createAsyncRoute(() => import('../views/TimestampNotes/TimestampNotes.vue'))

// Keep Settings in its own chunk so its styles retain their established load
// order. The app schedules this utility chunk once the first usable frame has
// rendered, avoiding startup contention without leaving the first navigation
// to pay its full parse cost.
export function preloadUtilityRoutes() {
  return loadSettingsWindow()
    .then(() => SettingsWindow.__asyncLoader?.())
    .catch((error) => {
      console.error('Failed to preload SettingsWindow', error)
    })
}

export function preloadWatchRoute() {
  return routePreloaders.get(Watch)?.().catch((error) => {
    console.error('Failed to preload Watch view', error)
  }) ?? Promise.resolve()
}

export const routes = [
  {
    path: '/home',
    name: 'home',
    meta: {
      title: getFixedInternalRouteTitle('/home'),
      hasResizableThumbnails: true
    },
    component: Home
  },
  {
    // Stands for the landing page, which users choose. At startup, App.vue
    // and the mobile tab service replace it with that page's route. The
    // Subscriptions page and title below are only a fallback, so don't treat
    // '/' as the Subscriptions page, e.g. when titling tabs.
    path: '/',
    name: 'default',
    meta: {
      title: 'Subscriptions',
      hasResizableThumbnails: true
    },
    component: Subscriptions
  },
  {
    path: '/subscriptions',
    name: 'subscriptions',
    meta: {
      title: getFixedInternalRouteTitle('/subscriptions'),
      hasResizableThumbnails: true
    },
    component: Subscriptions
  },
  {
    path: '/subscribedchannels',
    name: 'subscribedChannels',
    meta: {
      title: getFixedInternalRouteTitle('/subscribedchannels')
    },
    component: SubscribedChannels
  },
  ...(process.env.SUPPORTS_LOCAL_API
    ? [{
        path: '/trending',
        name: 'trending',
        meta: {
          title: getFixedInternalRouteTitle('/trending'),
          hasResizableThumbnails: true
        },
        component: Trending
      }]
    : []),
  {
    path: '/popular',
    name: 'popular',
    meta: {
      title: getFixedInternalRouteTitle('/popular'),
      hasResizableThumbnails: true
    },
    component: Popular
  },
  {
    path: '/userplaylists',
    name: 'userPlaylists',
    meta: {
      title: getFixedInternalRouteTitle('/userplaylists'),
      hasResizableThumbnails: true
    },
    component: UserPlaylists
  },
  {
    path: '/history',
    name: 'history',
    meta: {
      title: getFixedInternalRouteTitle('/history'),
      hasResizableThumbnails: true
    },
    component: History
  },
  {
    path: '/stats',
    name: 'stats',
    meta: {
      title: getFixedInternalRouteTitle('/stats')
    },
    component: Stats
  },
  {
    path: '/notes',
    name: 'notes',
    meta: {
      title: getFixedInternalRouteTitle('/notes')
    },
    component: TimestampNotes
  },
  // The desktop app's main process tracks them, see removedVideos.js
  ...(process.env.IS_ELECTRON
    ? [{
        path: '/removed-videos',
        name: 'removedVideos',
        meta: {
          title: getFixedInternalRouteTitle('/removed-videos')
        },
        component: RemovedVideos
      }]
    : [{ path: '/removed-videos', redirect: '/' }]),
  // Settings, Downloads, About and the Profile Manager open in the settings
  // window. Released builds also had routes for them, so restored and synced
  // tabs can still hold these paths.
  ...['/settings', '/settings/profile', '/downloads', '/about'].map(path => ({ path, redirect: '/' })),
  {
    path: '/search/:query',
    meta: {
      hasResizableThumbnails: true
    },
    component: SearchPage
  },
  {
    path: '/playlist/:id',
    meta: {
      hasResizableThumbnails: true
    },
    component: Playlist
  },
  {
    path: '/channel/:id/:currentTab?',
    meta: {
      hasResizableThumbnails: true
    },
    component: Channel
  },
  {
    path: '/watch/:id',
    component: Watch
  },
  ...(supportsYtDlp
    ? [{
        path: '/external-media',
        component: ExternalMedia
      }, {
        // Channels and playlists of other platforms, whose items play through yt-dlp
        path: '/external-channel',
        meta: {
          hasResizableThumbnails: true
        },
        component: ExternalChannel
      }, {
        path: '/external-playlist',
        meta: {
          hasResizableThumbnails: true
        },
        component: ExternalPlaylist
      }, {
        path: '/external-category',
        meta: {
          hasResizableThumbnails: true
        },
        component: ExternalCategory
      }, {
        path: '/twitch',
        name: 'twitch',
        meta: {
          title: getFixedInternalRouteTitle('/twitch'),
          hasResizableThumbnails: true
        },
        component: TwitchPage
      }]
    : [
        { path: '/external-media', redirect: '/' },
        { path: '/external-channel', redirect: '/' },
        { path: '/external-playlist', redirect: '/' },
        { path: '/external-category', redirect: '/' },
        { path: '/twitch', redirect: '/' }
      ]),
  {
    path: '/hashtag/:hashtag',
    meta: {
      hasResizableThumbnails: true
    },
    component: Hashtag
  },
  {
    path: '/post/:id',
    component: Post
  }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    // Logical tabs restore their own viewport after presenting the target.
    // A delayed router reset would move a restored floating player back inline.
    if (process.env.IS_ELECTRON || process.env.IS_CAPACITOR) {
      return false
    }

    const preserveScroll = window.history.state?.preserveScroll === true
    if (preserveScroll) {
      const state = { ...window.history.state }
      delete state.preserveScroll
      window.history.replaceState(state, '')
    }
    if (savedPosition === null && preserveScroll) {
      return false
    }

    return new Promise((resolve) => {
      setTimeout(() => {
        if (savedPosition !== null) {
          resolve(savedPosition)
        } else {
          resolve({ left: 0, top: 0 })
        }
      }, 500)
    })
  }
})

export function resolveRouteComponent(resolvedRoute) {
  return resolvedRoute.matched.at(-1)?.components?.default ?? null
}

export function preloadResolvedRoute(resolvedRoute) {
  const component = resolveRouteComponent(resolvedRoute)
  return routePreloaders.get(component)?.() ?? Promise.resolve()
}

export default router
