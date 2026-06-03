import AppKit

@MainActor
final class StatusBarController {
    private var statusItem: NSStatusItem
    private var timer: Timer?
    private var frameIndex = 0

    private let spinnerFrames = ["◐", "◓", "◑", "◒"]
    private let idleIcon = "●"
    private let waitingIcon = "❓"

    enum State {
        case idle, active, waiting
    }

    var state: State = .idle {
        didSet {
            if state != oldValue {
                switch state {
                case .active:
                    startAnimation()
                case .waiting:
                    stopAnimation()
                    statusItem.button?.title = waitingIcon
                case .idle:
                    stopAnimation()
                    statusItem.button?.title = idleIcon
                }
            }
        }
    }

    init() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.title = idleIcon
            button.font = NSFont.systemFont(ofSize: 14)
        }

        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Quit Working Indicator", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        statusItem.menu = menu
    }

    private func startAnimation() {
        frameIndex = 0
        updateFrame()
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.updateFrame()
            }
        }
    }

    private func stopAnimation() {
        timer?.invalidate()
        timer = nil
    }

    private func updateFrame() {
        statusItem.button?.title = spinnerFrames[frameIndex]
        frameIndex = (frameIndex + 1) % spinnerFrames.count
    }
}
