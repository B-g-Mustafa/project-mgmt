// swift-tools-version:5.9
import PackageDescription

// TallyKit: the iOS app's logic, as a Swift package so it can be built and tested from the command line.
//  TallyCore  models, progress engine, order keys, timestamps (no UI, no network)
//  TallySync  Supabase sign-in and REST client, SQLite store, sync engine (URLSession, no third-party packages)
//  TallyUI    the app model, configuration and view building blocks (no @State, so it builds with the command line tools alone)
//  TallyScreens  the SwiftUI screens. They use @State, which in recent SDKs is a macro whose plugin ships only with full Xcode.
let package = Package(
    name: "TallyKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "TallyCore", targets: ["TallyCore"]),
        .library(name: "TallySync", targets: ["TallySync"]),
        .library(name: "TallyUI", targets: ["TallyUI"]),
        .library(name: "TallyScreens", targets: ["TallyScreens"]),
    ],
    targets: [
        .target(name: "TallyCore"),
        .target(name: "TallySync", dependencies: ["TallyCore"]),
        .target(name: "TallyUI", dependencies: ["TallyCore", "TallySync"]),
        .target(name: "TallyScreens", dependencies: ["TallyCore", "TallySync", "TallyUI"]),
        .testTarget(name: "TallyTests", dependencies: ["TallyCore", "TallySync", "TallyUI"]),
    ]
)
