import UIKit
import Capacitor
import ScreenOrientationPlugin

@main
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        // iPad keeps system-managed orientation so split view remains available.
        if UIDevice.current.userInterfaceIdiom == .pad { return .all }
        return ScreenOrientation.getSupportedInterfaceOrientations()
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        BackupExclusion.apply()
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        // iOS mirrors the device screen to an external display scene without a
        // window. A SceneDelegate there would start a second app instance that
        // nobody can control.
        guard connectingSceneSession.role == .windowApplication else {
            return UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        }
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// Keeps the library, WebView data and widget data out of iCloud and computer
/// backups, like Android keeps them out of cloud backups. iOS can't tell those
/// from a transfer to a new device, so sync or a backup file moves the library.
enum BackupExclusion {
    static func apply() {
        let manager = FileManager.default
        let library = manager.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        var directories = [
            // The library database and download staging
            manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0],
            // Created before the WebView first stores data, so its first data is excluded too
            library.appendingPathComponent("WebKit", isDirectory: true),
            library.appendingPathComponent("Cookies", isDirectory: true),
        ]
        if let group = HomeWidgetStore.groupContainer {
            directories.append(group.appendingPathComponent("HomeWidgets", isDirectory: true))
            directories.append(group.appendingPathComponent("ShareActions", isDirectory: true))
        }
        for directory in directories { exclude(directory) }
    }

    /// Excluding a directory also excludes what it contains, including later files.
    static func exclude(_ directory: URL) {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var url = directory
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
        } catch {
            NSLog("Unable to exclude %@ from backups: %@", directory.lastPathComponent, error.localizedDescription)
        }
    }
}
