import AppIntents
import Foundation
import GRDB

/// Where App Intents read and write. The system runs an intent in the app or in the widget extension (a Control Center
/// control's action), so each process registers its own at launch: the app its `LocalStore`, so an intent it runs
/// redraws the open screen at once, and the extension the shared file, posting `AppGroup.changedNotification` so a
/// running app re-reads. Either way the write is a row in the one database, queued by the engine's triggers like a tap.
@MainActor
protocol IntentStore: AnyObject {
    func read<T>(_ body: (Database) throws -> T) throws -> T
    /// One transaction. Not `write`, which `LocalStore` already has for screens, where a failure is not thrown.
    func commit<T>(_ body: (Database) throws -> T) throws -> T
    /// After a write: tells the other process and the widgets, and sends the change before the intent returns, since
    /// the system may suspend the process as soon as it does.
    func didWrite() async
}

@MainActor
enum Intents {
    static var store: (any IntentStore)?
    /// Set by the app: focuses the add field.
    static var quickAdd: (() -> Void)?

    static func registered() throws -> any IntentStore {
        guard let store else { throw IntentFailure.notReady }
        return store
    }

    /// The list an intent uses when none is named: the one open in the app, else the first list.
    static func defaultListID(_ db: Database) throws -> String {
        let saved = AppGroup.defaults.string(forKey: AppGroup.Key.currentList)
        if let saved, try ShoppingList.fetch(db, id: saved) != nil { return saved }
        return ShoppingList.main.id
    }

    /// Waits for `operation` at most `limit`, so an intent offline still answers: the change stays in the outbox.
    static func atMost(_ limit: Duration, _ operation: @escaping @Sendable () async -> Void) async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask(operation: operation)
            group.addTask { try? await Task.sleep(for: limit) }
            await group.next()
            group.cancelAll()
        }
    }
}

enum IntentFailure: Error, CustomLocalizedStringResourceConvertible {
    case notReady
    case nothingToAdd
    case noSuchList
    case noSuchItem

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notReady: "Open ShopALotl once, then try again."
        case .nothingToAdd: "There was nothing to add."
        case .noSuchList: "That list is gone."
        case .noSuchItem: "That item is no longer on the list."
        }
    }
}
