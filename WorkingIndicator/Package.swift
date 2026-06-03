// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "WorkingIndicator",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "WorkingIndicator",
            path: "Sources/WorkingIndicator"
        ),
    ]
)
