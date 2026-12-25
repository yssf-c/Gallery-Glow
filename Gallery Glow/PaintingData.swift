//
//  PaintingData.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import Foundation

nonisolated final class PaintingData: Sendable {
    static let shared = PaintingData()

    let artists: [Artist]
    let allPaintings: [Painting]
    let directorsCut: [Painting]
    let paintingsByImageName: [String: Painting]

    private init() {
        // Gustav Klimt
        let klimtPaintings = [
            Painting(title: "Curled Up Girl on Bed", year: 1917, artistName: "Gustav Klimt", imageName: "Klimt/curled_up_girl_on_bed_1974.83.1", description: "An intimate drawing showing Klimt's mastery of the human form.", aspectRatio: 4096.0 / 2698.0, forceFullScreen: true)
        ]

        // Edvard Munch
        let munchPaintings = [
            Painting(title: "Linde Frieze", year: 1904, artistName: "Edvard Munch", imageName: "Munch/Linde_Frieze", description: "Part of a decorative frieze commissioned for Dr. Max Linde's home.", aspectRatio: 2133.0 / 1185.0, forceFullScreen: true)
        ]

        // Michelangelo
        let michelangeloPaintings = [
            Painting(title: "The Creation of Adam", year: 1512, artistName: "Michelangelo", imageName: "Michelangelo/Creation_of_Adam", description: "The iconic Sistine Chapel fresco depicting God giving life to the first man.", aspectRatio: 3524.0 / 1599.0, forceFullScreen: true)
        ]

        // Edward Hopper
        let hopperPaintings = [
            Painting(title: "Nighthawks", year: 1942, artistName: "Edward Hopper", imageName: "Hopper/Nighthawks", description: "An iconic depiction of urban isolation, showing customers in a late-night diner in New York City.", aspectRatio: 4096.0 / 2235.0, forceFullScreen: true)
        ]

        // Sandro Botticelli
        let botticelliPaintings = [
            Painting(title: "The Birth of Venus", year: 1485, artistName: "Sandro Botticelli", imageName: "Botticelli/Birth_of_Venus", description: "A mythological masterpiece depicting the goddess Venus emerging from the sea as a fully grown woman.", aspectRatio: 3840.0 / 2411.0, forceFullScreen: true)
        ]

        // Claude Monet
        let monetPaintings = [
            Painting(title: "Stacks of Wheat (End of Summer)", year: 1891, artistName: "Claude Monet", imageName: "Monet/Stacks_of_Wheat_End_of_Summer", description: "A wide view from Monet's Stacks of Wheat series, capturing the late-season fields near Giverny through layered color and light.", aspectRatio: 3000.0 / 1773.0, forceFullScreen: true),
            Painting(title: "Cliffs at Pourville", year: 1882, artistName: "Claude Monet", imageName: "Monet/Cliffs_at_Pourville", description: "Two figures on a grassy clifftop look out over sailboats scattered across a pale green sea.", aspectRatio: 3840.0 / 2290.0, forceFullScreen: true)
        ]

        // Frederic Edwin Church
        let churchPaintings = [
            Painting(title: "Heart of the Andes", year: 1859, artistName: "Frederic Edwin Church", imageName: "Church/Heart_of_the_Andes", description: "A sweeping South American landscape that layers mountain, forest, water, and sky into a dramatic panoramic view.", aspectRatio: 4096.0 / 2256.0, forceFullScreen: true)
        ]

        // Emanuel Leutze
        let leutzePaintings = [
            Painting(title: "Washington Crossing the Delaware", year: 1851, artistName: "Emanuel Leutze", imageName: "Leutze/Washington_Crossing_the_Delaware", description: "A monumental history painting of George Washington and the Continental Army crossing the Delaware River.", aspectRatio: 4096.0 / 2400.0, forceFullScreen: true)
        ]

        // Frans Post
        let postPaintings = [
            Painting(title: "A Brazilian Landscape", year: 1650, artistName: "Frans Post", imageName: "Post/A_Brazilian_Landscape", description: "An early Dutch view of Brazil, composed as a wide tropical landscape with figures, trees, and distant settlement.", aspectRatio: 4096.0 / 2701.0, forceFullScreen: true)
        ]

        // Hendrick Avercamp
        let avercampPaintings = [
            Painting(title: "Winter Landscape with Ice Skaters", year: 1608, artistName: "Hendrick Avercamp", imageName: "Avercamp/Winter_Landscape_with_Ice_Skaters", description: "Villagers skate, play, and stroll on a frozen Dutch waterway beneath a pale winter sky.", aspectRatio: 3925.0 / 2160.0, forceFullScreen: true)
        ]

        // Katsushika Hokusai
        let hokusaiPaintings = [
            Painting(title: "Fine Wind, Clear Weather", year: 1831, artistName: "Katsushika Hokusai", imageName: "Hokusai/Fine_Wind_Clear_Weather", description: "Mount Fuji glows red at dawn beneath drifting clouds, from the woodblock series Thirty-Six Views of Mount Fuji.", aspectRatio: 3840.0 / 2160.0, forceFullScreen: true)
        ]

        // Albert Bierstadt
        let bierstadtPaintings = [
            Painting(title: "Among the Sierra Nevada, California", year: 1868, artistName: "Albert Bierstadt", imageName: "Bierstadt/Among_the_Sierra_Nevada", description: "Shafts of light break over a still mountain lake as deer gather at the water’s edge.", aspectRatio: 3840.0 / 2160.0, forceFullScreen: true)
        ]

        // Berthe Morisot
        let morisotPaintings = [
            Painting(title: "The Harbor at Lorient", year: 1869, artistName: "Berthe Morisot", imageName: "Morisot/The_Harbor_at_Lorient", description: "A woman with a parasol sits on the harbor wall at Lorient, Brittany, while ships lie at anchor in quiet light.", aspectRatio: 3840.0 / 2276.0, forceFullScreen: true)
        ]

        // Utagawa Hiroshige
        let hiroshigePaintings = [
            Painting(title: "Eight Views of Kanazawa at Night", year: 1857, artistName: "Utagawa Hiroshige", imageName: "Hiroshige/Eight_Views_of_Kanazawa_at_Night", description: "Geese cross a full moon above the bay of Kanazawa in a woodblock print spread over three sheets.", aspectRatio: 3840.0 / 2160.0, forceFullScreen: true)
        ]

        // Winslow Homer
        let homerPaintings = [
            Painting(title: "Breezing Up", year: 1876, artistName: "Winslow Homer", imageName: "Homer/Breezing_Up", description: "A man and three boys lean into a fresh breeze as their catboat heels off Gloucester, Massachusetts.", aspectRatio: 3840.0 / 2160.0, forceFullScreen: true)
        ]

        // John Constable
        let constablePaintings = [
            Painting(title: "Wivenhoe Park, Essex", year: 1816, artistName: "John Constable", imageName: "Constable/Wivenhoe_Park", description: "Cows graze and swans drift across the lake on an English country estate under towering clouds.", aspectRatio: 3989.0 / 2160.0, forceFullScreen: true)
        ]

        // Jasper Francis Cropsey
        let cropseyPaintings = [
            Painting(title: "Autumn – On the Hudson River", year: 1860, artistName: "Jasper Francis Cropsey", imageName: "Cropsey/Autumn_On_the_Hudson_River", description: "Sunlight breaks through clouds over the Hudson River valley, framed by blazing autumn trees.", aspectRatio: 3928.0 / 2160.0, forceFullScreen: true)
        ]

        // Eugène Boudin
        let boudinPaintings = [
            Painting(title: "The Beach at Villerville", year: 1864, artistName: "Eugène Boudin", imageName: "Boudin/The_Beach_at_Villerville", description: "Fashionable visitors gather on a Normandy beach as the sun sets over the Channel.", aspectRatio: 3840.0 / 2278.0, forceFullScreen: true)
        ]

        // Aelbert Cuyp
        let cuypPaintings = [
            Painting(title: "Landscape with Herdsmen", year: 1655, artistName: "Aelbert Cuyp", imageName: "Cuyp/Landscape_with_Herdsmen", description: "Herdsmen and a rider in red pause beside resting cattle in golden Dutch evening light.", aspectRatio: 3840.0 / 2243.0, forceFullScreen: true)
        ]

        // Fitz Henry Lane
        let lanePaintings = [
            Painting(title: "Becalmed off Halfway Rock", year: 1860, artistName: "Fitz Henry Lane", imageName: "Lane/Becalmed_off_Halfway_Rock", description: "Sailing ships and small boats wait for wind on glassy water off the Massachusetts coast.", aspectRatio: 3840.0 / 2206.0, forceFullScreen: true)
        ]

        // Create artists
        artists = [
            Artist(name: "Gustav Klimt", birthYear: 1862, deathYear: 1918, nationality: "Austrian", paintings: klimtPaintings),
            Artist(name: "Edvard Munch", birthYear: 1863, deathYear: 1944, nationality: "Norwegian", paintings: munchPaintings),
            Artist(name: "Michelangelo", birthYear: 1475, deathYear: 1564, nationality: "Italian", paintings: michelangeloPaintings),
            Artist(name: "Edward Hopper", birthYear: 1882, deathYear: 1967, nationality: "American", paintings: hopperPaintings),
            Artist(name: "Sandro Botticelli", birthYear: 1445, deathYear: 1510, nationality: "Italian", paintings: botticelliPaintings),
            Artist(name: "Claude Monet", birthYear: 1840, deathYear: 1926, nationality: "French", paintings: monetPaintings),
            Artist(name: "Frederic Edwin Church", birthYear: 1826, deathYear: 1900, nationality: "American", paintings: churchPaintings),
            Artist(name: "Emanuel Leutze", birthYear: 1816, deathYear: 1868, nationality: "German-American", paintings: leutzePaintings),
            Artist(name: "Frans Post", birthYear: 1612, deathYear: 1680, nationality: "Dutch", paintings: postPaintings),
            Artist(name: "Hendrick Avercamp", birthYear: 1585, deathYear: 1634, nationality: "Dutch", paintings: avercampPaintings),
            Artist(name: "Katsushika Hokusai", birthYear: 1760, deathYear: 1849, nationality: "Japanese", paintings: hokusaiPaintings),
            Artist(name: "Albert Bierstadt", birthYear: 1830, deathYear: 1902, nationality: "German-American", paintings: bierstadtPaintings),
            Artist(name: "Berthe Morisot", birthYear: 1841, deathYear: 1895, nationality: "French", paintings: morisotPaintings),
            Artist(name: "Utagawa Hiroshige", birthYear: 1797, deathYear: 1858, nationality: "Japanese", paintings: hiroshigePaintings),
            Artist(name: "Winslow Homer", birthYear: 1836, deathYear: 1910, nationality: "American", paintings: homerPaintings),
            Artist(name: "John Constable", birthYear: 1776, deathYear: 1837, nationality: "British", paintings: constablePaintings),
            Artist(name: "Jasper Francis Cropsey", birthYear: 1823, deathYear: 1900, nationality: "American", paintings: cropseyPaintings),
            Artist(name: "Eugène Boudin", birthYear: 1824, deathYear: 1898, nationality: "French", paintings: boudinPaintings),
            Artist(name: "Aelbert Cuyp", birthYear: 1620, deathYear: 1691, nationality: "Dutch", paintings: cuypPaintings),
            Artist(name: "Fitz Henry Lane", birthYear: 1804, deathYear: 1865, nationality: "American", paintings: lanePaintings)
        ]

        // Flatten all paintings for easy access
        allPaintings = artists.flatMap { $0.paintings }

        // Director's Cut - curated selection of fullscreen-optimized paintings
        directorsCut = allPaintings.filter { $0.forceFullScreen }

        // Links and recents look paintings up by image name
        paintingsByImageName = Dictionary(uniqueKeysWithValues: allPaintings.map { ($0.imageName, $0) })
    }

    /// Returns the painting with this image name, or nil if it left the catalog
    func painting(named imageName: String) -> Painting? {
        paintingsByImageName[imageName]
    }

    /// Returns a deterministic "painting of the day" based on the current date
    /// Only selects from Director's Cut paintings (16:9 ratio optimized)
    func paintingOfTheDay(on date: Date = Date(), calendar: Calendar = .current) -> Painting {
        let dayOfYear = calendar.ordinality(of: .day, in: .year, for: date) ?? 1
        let index = (dayOfYear - 1) % directorsCut.count
        return directorsCut[index]
    }
}
