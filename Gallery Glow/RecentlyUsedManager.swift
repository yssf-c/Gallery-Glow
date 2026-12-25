//
//  RecentlyUsedManager.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import Foundation
import TVServices
import Observation

/// Represents a recently used item (either a painting or gradient).
/// This file is compiled into both the app and the Gallery Shelf extension targets,
/// so both sides always share the same JSON schema.
nonisolated struct RecentlyUsedItem: Codable, Equatable, Sendable {
    nonisolated enum ItemType: String, Codable, Sendable {
        case painting
        case gradient
    }

    let type: ItemType
    let identifier: String  // For paintings: imageName, for gradients: palette rawValue
    let title: String
    let subtitle: String?   // Artist name for paintings, description for gradients
    let timestamp: Date

    static func == (lhs: RecentlyUsedItem, rhs: RecentlyUsedItem) -> Bool {
        lhs.type == rhs.type && lhs.identifier == rhs.identifier
    }
}

/// Reads and writes the App Group snapshot. `UserDefaults` is thread-safe, and in
/// background mode `notify` only ever runs on the manager's serial queue.
nonisolated private struct RecentItemsStorage: @unchecked Sendable {
    let defaults: UserDefaults?
    let notify: () -> Void

    func save(_ items: [RecentlyUsedItem]) {
        if let data = try? JSONEncoder().encode(items) {
            defaults?.set(data, forKey: RecentlyUsedManager.recentlyUsedKey)
        }
        notify()
    }

    func clear() {
        defaults?.removeObject(forKey: RecentlyUsedManager.recentlyUsedKey)
        notify()
    }
}

/// Manages recently used paintings and gradients with persistence via App Groups
@MainActor @Observable
final class RecentlyUsedManager {
    static let shared = RecentlyUsedManager(persistAsync: true)

    /// Key for storing recently used items
    nonisolated fileprivate static let recentlyUsedKey = "recentlyUsedItems"

    /// Maximum number of recent items to keep
    nonisolated private static let maxRecentItems = 10

    @ObservationIgnored private let storage: RecentItemsStorage
    /// Serial, so writes land in order and never before the initial load.
    /// Nil means every read and write happens synchronously.
    @ObservationIgnored private let queue: DispatchQueue?
    @ObservationIgnored private var isLoading: Bool
    @ObservationIgnored private var clearedWhileLoading = false
    private(set) var items: [RecentlyUsedItem]

    /// - Parameter persistAsync: Moves storage and Top Shelf notifications off the
    ///   main thread. `items` starts empty and fills in once the load finishes.
    init(defaults: UserDefaults? = UserDefaults(suiteName: "group.com.galleryglow.shared"),
         notify: @escaping () -> Void = RecentlyUsedManager.notifyTopShelf,
         persistAsync: Bool = false) {
        let storage = RecentItemsStorage(defaults: defaults, notify: notify)
        let queue = persistAsync ? DispatchQueue(label: "com.galleryglow.recents", qos: .userInitiated) : nil
        self.storage = storage
        self.queue = queue
        isLoading = persistAsync
        items = persistAsync ? [] : RecentlyUsedManager.loadItems(from: defaults)

        queue?.async { [weak self] in
            let saved = RecentlyUsedManager.loadItems(from: storage.defaults)
            Task { @MainActor [weak self] in self?.finishLoading(saved) }
        }
    }

    // MARK: - Public API

    /// Reads the saved items, most recent first, without duplicates. The Top Shelf
    /// extension calls this directly, so it needs neither the manager nor the main actor.
    nonisolated static func loadItems(from defaults: UserDefaults?) -> [RecentlyUsedItem] {
        guard let data = defaults?.data(forKey: recentlyUsedKey),
              let saved = try? JSONDecoder().decode([RecentlyUsedItem].self, from: data) else { return [] }
        return uniqueItems(saved.sorted { $0.timestamp > $1.timestamp })
    }

    /// Tells tvOS that the Top Shelf content changed
    nonisolated static func notifyTopShelf() {
        TVTopShelfContentProvider.topShelfContentDidChange()
    }

    /// Add a painting to recently used
    func addPainting(_ painting: Painting) {
        let item = RecentlyUsedItem(
            type: .painting,
            identifier: painting.imageName,
            title: painting.title,
            subtitle: painting.artistName,
            timestamp: Date()
        )
        addItem(item)
    }

    /// Add a gradient to recently used
    func addGradient(palette: String, description: String) {
        let item = RecentlyUsedItem(
            type: .gradient,
            identifier: palette,
            title: palette,
            subtitle: description,
            timestamp: Date()
        )
        addItem(item)
    }

    /// Reads the saved items again, sorted by most recent first
    func getRecentItems() -> [RecentlyUsedItem] {
        RecentlyUsedManager.loadItems(from: storage.defaults)
    }

    /// Get recently used paintings only
    func getRecentPaintings() -> [RecentlyUsedItem] {
        getRecentItems().filter { $0.type == .painting }
    }

    /// Get recently used gradients only
    func getRecentGradients() -> [RecentlyUsedItem] {
        getRecentItems().filter { $0.type == .gradient }
    }

    /// Clear all recently used items
    func clearAll() {
        guard isLoading || !items.isEmpty else { return }
        clearedWhileLoading = isLoading
        items = []
        persist { $0.clear() }
    }

    // MARK: - Private Helpers

    /// Keeps the first occurrence of each item, up to the maximum count
    nonisolated private static func uniqueItems(_ items: [RecentlyUsedItem]) -> [RecentlyUsedItem] {
        var seen = Set<String>()
        return Array(items.filter {
            seen.insert("\($0.type.rawValue)/\($0.identifier)").inserted
        }.prefix(maxRecentItems))
    }

    private func finishLoading(_ saved: [RecentlyUsedItem]) {
        isLoading = false
        let saved = clearedWhileLoading ? [] : saved
        guard !items.isEmpty else {
            if !saved.isEmpty { items = saved }
            return
        }
        // Items opened during the load are newer than anything saved.
        let merged = RecentlyUsedManager.uniqueItems(items + saved)
        items = merged
        persist { $0.save(merged) }
    }

    private func addItem(_ item: RecentlyUsedItem) {
        // Reopening the latest item changes nothing that is shown or saved.
        if let first = items.first, first == item,
           first.title == item.title, first.subtitle == item.subtitle { return }

        // Publish immediately so the gallery reflects the selection on return.
        let updated = RecentlyUsedManager.uniqueItems([item] + items)
        items = updated

        // Saving now would drop the items still being read. `finishLoading` saves both.
        guard !isLoading else { return }
        persist { $0.save(updated) }
    }

    private func persist(_ work: @escaping @Sendable (RecentItemsStorage) -> Void) {
        guard let queue else {
            work(storage)
            return
        }
        queue.async { [storage] in work(storage) }
    }
}
