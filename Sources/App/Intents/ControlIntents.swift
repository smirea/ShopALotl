import AppIntents
import Foundation

/// Puts a remembered item back on its list with its usual amount, as a tap on a due staple does. The Control Center
/// control runs it in the widget extension; Shortcuts may run it in the app.
struct AddStapleIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Staple"
    static let description = IntentDescription("Puts an item the list remembers back on it, with its usual amount.")

    /// Optional only so a control not yet configured still has an action; running it then asks for the item.
    @Parameter(title: "Item") var item: ItemEntity?

    init() {}

    init(_ item: ItemEntity?) {
        self.item = item
    }

    static var parameterSummary: some ParameterSummary { Summary("Add \(\.$item) again") }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let item else { throw $item.needsValueError() }
        guard let id = item.itemID else { throw IntentFailure.noSuchItem }
        let store = try Intents.registered()
        let (name, listName) = try store.commit { db in
            guard let list = try ShoppingList.fetch(db, id: id.listID) else { throw IntentFailure.noSuchList }
            let name = try Item.fetchOne(db, key: id.text)?.name ?? item.name
            var change = ItemChange()
            try ItemWrites.add(db, [Entry(key: id.key, name: name)], to: id.listID, at: .now, change: &change)
            return (name, list.name)
        }
        await store.didWrite()
        return .result(dialog: "Added \(name) to \(listName).")
    }
}

/// Opens the app with the add field focused, for the Control Center control. It runs in the app, which the system
/// brings forward first: an `OpenURLIntent` returned from the widget extension opened nothing.
struct QuickAddIntent: AppIntent {
    static let title: LocalizedStringResource = "Quick Add"
    static let description = IntentDescription("Opens ShopALotl ready to type an item.")
    static let supportedModes: IntentModes = .foreground

    @MainActor
    func perform() async throws -> some IntentResult {
        Intents.quickAdd?()
        return .result()
    }
}
