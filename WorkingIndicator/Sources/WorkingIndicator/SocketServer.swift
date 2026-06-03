import Foundation

final class SocketServer: @unchecked Sendable {
    private let socketPath: String
    private var socketFD: Int32 = -1
    private var clients: Set<String> = []
    private var waitingClients: Set<String> = []
    private var connectedHandles: [FileHandle] = []
    private let lock = NSLock()
    private var onStateChanged: (@MainActor (String) -> Void)?

    var activeClientCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return clients.count
    }

    init(socketPath: String = "/tmp/working-indicator.sock", onStateChanged: @escaping @MainActor (String) -> Void) {
        self.socketPath = socketPath
        self.onStateChanged = onStateChanged
    }

    func start() throws {
        unlink(socketPath)

        socketFD = socket(AF_UNIX, SOCK_STREAM, 0)
        guard socketFD >= 0 else {
            throw NSError(domain: "SocketServer", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create socket"])
        }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let pathBytes = Array(socketPath.utf8CString)
        let sunPathSize = MemoryLayout.size(ofValue: addr.sun_path)
        withUnsafeMutableBytes(of: &addr.sun_path) { rawBuf in
            let count = min(pathBytes.count, sunPathSize - 1)
            for i in 0..<count {
                rawBuf[i] = UInt8(bitPattern: pathBytes[i])
            }
        }

        let bindResult = withUnsafePointer(to: &addr) { addrPtr in
            addrPtr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPtr in
                bind(socketFD, sockaddrPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bindResult == 0 else {
            close(socketFD)
            throw NSError(domain: "SocketServer", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to bind: \(String(cString: strerror(errno)))"])
        }

        guard listen(socketFD, 5) == 0 else {
            close(socketFD)
            throw NSError(domain: "SocketServer", code: 3, userInfo: [NSLocalizedDescriptionKey: "Failed to listen"])
        }

        DispatchQueue.global(qos: .utility).async { [weak self] in
            self?.acceptLoop()
        }
    }

    func stop() {
        if socketFD >= 0 {
            close(socketFD)
            socketFD = -1
        }
        unlink(socketPath)
        lock.lock()
        connectedHandles.removeAll()
        lock.unlock()
    }

    private func acceptLoop() {
        while socketFD >= 0 {
            var clientAddr = sockaddr_un()
            var clientAddrLen = socklen_t(MemoryLayout<sockaddr_un>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) { addrPtr in
                addrPtr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPtr in
                    accept(socketFD, sockaddrPtr, &clientAddrLen)
                }
            }

            guard clientFD >= 0 else { break }

            let handle = FileHandle(fileDescriptor: clientFD, closeOnDealloc: true)
            lock.lock()
            connectedHandles.append(handle)
            lock.unlock()

            DispatchQueue.global(qos: .utility).async { [weak self] in
                self?.handleConnection(handle)
            }
        }
    }

    private func handleConnection(_ handle: FileHandle) {
        var buffer = Data()

        while true {
            let data = handle.availableData
            if data.isEmpty { break }

            buffer.append(data)

            while let newlineRange = buffer.range(of: Data([0x0A])) {
                let messageData = buffer.subdata(in: buffer.startIndex..<newlineRange.lowerBound)
                buffer.removeSubrange(buffer.startIndex...newlineRange.lowerBound)

                if let message = try? JSONSerialization.jsonObject(with: messageData) as? [String: Any] {
                    let response = processMessage(message)
                    if let responseData = try? JSONSerialization.data(withJSONObject: response),
                       let responseStr = String(data: responseData, encoding: .utf8) {
                        handle.write(Data((responseStr + "\n").utf8))
                    }
                }
            }
        }

        lock.lock()
        connectedHandles.removeAll { $0 === handle }
        lock.unlock()
    }

    private func processMessage(_ message: [String: Any]) -> [String: Any] {
        guard let action = message["action"] as? String else {
            return ["error": "missing action"]
        }

        lock.lock()
        let oldState = computeState()

        switch action {
        case "start":
            if let client = message["client"] as? String {
                clients.insert(client)
                waitingClients.remove(client)
            }
        case "stop":
            if let client = message["client"] as? String {
                clients.remove(client)
                waitingClients.remove(client)
            }
        case "waiting":
            if let client = message["client"] as? String {
                waitingClients.insert(client)
                clients.remove(client)
            }
        case "stop_all":
            clients.removeAll()
            waitingClients.removeAll()
        case "status":
            let state = computeState()
            let result: [String: Any] = ["state": state, "active": state == "active", "clients": Array(clients), "waitingClients": Array(waitingClients)]
            lock.unlock()
            return result
        default:
            lock.unlock()
            return ["error": "unknown action: \(action)"]
        }

        let newState = computeState()
        lock.unlock()

        if newState != oldState {
            let callback = onStateChanged
            DispatchQueue.main.async {
                callback?(newState)
            }
        }

        return ["ok": true, "state": newState, "clientCount": clients.count + waitingClients.count]
    }

    private func computeState() -> String {
        if !clients.isEmpty { return "active" }
        if !waitingClients.isEmpty { return "waiting" }
        return "idle"
    }
}
