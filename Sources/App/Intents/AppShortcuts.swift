import AppIntents
import Foundation
import GRDB
#if os(iOS)
import WidgetKit
#endif

/// Siri phrases that work with no setup. A phrase can hold only entity parameters, so Siri asks for the items to add.
struct ShopALotlShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddItemsIntent(),
            phrases: [
                "Add to \(.applicationName)",
                "Add items to \(.applicationName)",
                "Add to my \(\.$list) in \(.applicationName)",
                "Add to \(\.$list) in \(.applicationName)",
            ],
            shortTitle: "Add Items",
            systemImageName: "plus"
        )
        AppShortcut(
            intent: ShowListIntent(),
            phrases: [
                "What's on my \(.applicationName) list",
                "Show my \(.applicationName) list",
                "What's on my \(\.$list) in \(.applicationName)",
                "Show my \(\.$list) in \(.applicationName)",
            ],
            shortTitle: "Show List",
            systemImageName: "list.bullet"
        )
        AppShortcut(
            intent: CheckOffItemIntent(),
            phrases: [
                "Check off \(\.$item) in \(.applicationName)",
                "Check off an item in \(.applicationName)",
            ],
            shortTitle: "Check Off Item",
            systemImageName: "checkmark.circle"
        )
        AppShortcut(
            intent: RemoveItemIntent(),
            phrases: [
                "Remove \(\.$item) from \(.applicationName)",
                "Remove an item from \(.applicationName)",
            ],
            shortTitle: "Remove Item",
            systemImageName: "trash"
        )
    }
}

extension LocalStore: IntentStore {
    func read<T>(_ body: (Database) throws -> T) throws -> T {
        try database.pool.read(body)
    }

    func commit<T>(_ body: (Database) throws -> T) throws -> T {
        try database.pool.write(body)
    }

    /// The screens and the widget's watch see the write through the pool's observations. The widget is reloaded here
    /// too, since an intent may have launched the app in the background and the system may suspend it on return.
    func didWrite() async {
        #if os(iOS)
        WidgetCenter.shared.reloadTimelines(ofKind: AppGroup.widgetKind)
        #endif
        await Intents.atMost(.seconds(5)) { await self.syncNow() }
    }
}
