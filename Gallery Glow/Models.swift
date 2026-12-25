//
//  Models.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import Foundation

nonisolated struct Artist: Identifiable, Hashable, Sendable {
    /// Deterministic ID derived from artist name (stable across app launches)
    var id: String { name }
    let name: String
    let birthYear: Int
    let deathYear: Int?
    let nationality: String
    let paintings: [Painting]

    var lifespan: String {
        if let death = deathYear {
            return "\(birthYear) - \(death)"
        }
        return "\(birthYear) - Present"
    }
}

nonisolated struct Painting: Identifiable, Hashable, Sendable {
    /// Deterministic ID derived from imageName (unique per painting, stable across app launches)
    var id: String { imageName }
    let title: String
    let year: Int
    let artistName: String
    let imageName: String
    let description: String
    /// Width over height of the shipped image. `validate.py` checks it against the file.
    let aspectRatio: Double?
    let forceFullScreen: Bool

    init(title: String, year: Int, artistName: String, imageName: String, description: String, aspectRatio: Double? = nil, forceFullScreen: Bool = false) {
        self.title = title
        self.year = year
        self.artistName = artistName
        self.imageName = imageName
        self.description = description
        self.aspectRatio = aspectRatio
        self.forceFullScreen = forceFullScreen
    }
}
