import AppKit

class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusBarController: StatusBarController!
    private var socketServer: SocketServer!

    @MainActor
    func applicationDidFinishLaunching(_ notification: Notification) {
        statusBarController = StatusBarController()

        socketServer = SocketServer { [weak self] state in
            switch state {
            case "active":
                self?.statusBarController.state = .active
            case "waiting":
                self?.statusBarController.state = .waiting
            default:
                self?.statusBarController.state = .idle
            }
        }

        do {
            try socketServer.start()
        } catch {
            NSLog("WorkingIndicator: Failed to start socket server: \(error)")
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        socketServer.stop()
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
