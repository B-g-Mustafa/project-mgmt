// swift-tools-version:5.9
import PackageDescription

// PaceKit: the iOS app's logic, as a Swift package so it can be built and tested from the command line.
//  PaceCore  models, progress engine, order keys, timestamps (no UI, no network)
//  PaceSync  Supabase sign-in and REST client, SQLite store, sync engine (URLSession, no third-party packages)
//  PaceUI    the app model, configuration and view building blocks (no @State, so it builds with the command line tools alone)
//  PaceScreens  the SwiftUI screens. They use @State, which in recent SDKs is a macro whose plugin ships only with full Xcode.
let package = Package(
    name: "PaceKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "PaceCore", targets: ["PaceCore"]),
        .library(name: "PaceSync", targets: ["PaceSync"]),
        .library(name: "PaceUI", targets: ["PaceUI"]),
        .library(name: "PaceScreens", targets: ["PaceScreens"]),
    ],
    targets: [
        .target(name: "PaceCore"),
        .target(name: "PaceSync", dependencies: ["PaceCore"]),
        .target(name: "PaceUI", dependencies: ["PaceCore", "PaceSync"]),
        .target(name: "PaceScreens", dependencies: ["PaceCore", "PaceSync", "PaceUI"], resources: [.process("Resources")]),
        .testTarget(name: "PaceTests", dependencies: ["PaceCore", "PaceSync", "PaceUI"]),
    ]
)
