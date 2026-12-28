#!/usr/bin/env bash
# Run the same Foundation-only source and Swift Testing suites on Linux or Mac
# without an Apple SDK, simulator, network dependency, or changes to the app.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch="$(mktemp -d "${TMPDIR:-/tmp}/gallery-core.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/Sources/Gallery_Glow" "$scratch/Tests/CoreTests"
cp "Gallery Glow/"{Models,PaintingData,ArtConditions,ForecastCache,Exhibition,CloseLook,Mystery,ViewingTimer,StrokeFilm,CanvasSession}.swift "$scratch/Sources/Gallery_Glow/"
cp "Gallery GlowTests/"{ArtConditions,ForecastCache,Exhibition,CloseLook,Mystery,ViewingTimer,Canvas}Tests.swift "$scratch/Tests/CoreTests/"
cp "Gallery Glow/Pigments.json" "Gallery Glow/Details.json" "Gallery Glow/Cases.json" "$scratch/Sources/Gallery_Glow/"
cp -r "Gallery Glow/Canvases" "$scratch/Sources/Gallery_Glow/"
cat > "$scratch/Package.swift" <<'SWIFT'
// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "GalleryCore",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "Gallery_Glow", resources: [.copy("Pigments.json"), .copy("Details.json"), .copy("Cases.json"), .copy("Canvases")], swiftSettings: [.defaultIsolation(MainActor.self)]),
        .testTarget(name: "CoreTests", dependencies: ["Gallery_Glow"])
    ]
)
SWIFT
swift test --package-path "$scratch" -j 2
