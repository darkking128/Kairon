// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Kairon",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "Kairon", targets: ["Kairon"])],
    targets: [.target(name: "Kairon")],
    swiftLanguageModes: [.v5]
)
