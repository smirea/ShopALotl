import AppIntents
import Foundation
import GRDB
import SwiftUI

/// Adds typed or spoken text to a list, read as the add field reads it, so amounts, notes, and aisles come out the same.
struct AddItemsIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Items"
    static let description = IntentDescription("Adds items to a list. “Milk, 2 eggs and bread” is three items.")

    @Parameter(title: "Items", requestValueDialog: "What should I add?") var items: String
    @Parameter(title: "List", description: "The list open in ShopALotl when none is chosen.") var list: ListEntity?

    static var parameterSummary: some ParameterSummary { Summary("Add \(\.$items) to \(\.$list)") }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[ItemEntity]> & ProvidesDialog {
        let entries = EntryParser.spokenEntries(in: items)
        guard !entries.isEmpty else { throw IntentFailure.nothingToAdd }
        let store = try Intents.registered()
        let (target, added) = try store.commit { db in
            let listID = try list?.id ?? Intents.defaultListID(db)
            guard let target = try ShoppingList.fetch(db, id: listID) else { throw IntentFailure.noSuchList }
            var change = ItemChange()
            try ItemWrites.add(db, entries, to: listID, at: .now, change: &change)
            let added = try entries.compactMap { try Item.fetchOne(db, key: ItemID(listID: listID, key: $0.key).text) }
            return (target, added)
        }
        await store.didWrite()
        let names = added.map(\.name).formatted(.list(type: .and))
        return .result(value: added.map { ItemEntity($0, listName: target.name) }, dialog: "Added \(names) to \(target.name).")
    }
}

struct CheckOffItemIntent: AppIntent {
    static let title: LocalizedStringResource = "Check Off Item"
    static let description = IntentDescription("Checks an item off its list, or puts a checked one back.")

    @Parameter(title: "Item") var item: ItemEntity
    @Parameter(title: "Checked", default: true) var checked: Bool

    static var parameterSummary: some ParameterSummary {
        When(\.$checked, .equalTo, true) {
            Summary("Check off \(\.$item)") { \.$checked }
        } otherwise: {
            Summary("Uncheck \(\.$item)") { \.$checked }
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let id = item.itemID else { throw IntentFailure.noSuchItem }
        let store = try Intents.registered()
        let current = try store.commit { db in
            guard var current = try Item.fetchOne(db, key: id.text), current.isOnList else { throw IntentFailure.noSuchItem }
            if (current.state == .checked) != checked { current = try ItemWrites.toggle(db, id, at: .now).rows.last?.after ?? current }
            return current
        }
        await store.didWrite()
        return .result(dialog: checked ? "Checked off \(current.name)." : "\(current.name) is back on the list.")
    }
}

/// Takes an item off its list as a swipe does: one bought before is remembered for suggestions.
struct RemoveItemIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Item"
    static let description = IntentDescription("Takes an item off its list.")

    @Parameter(title: "Item") var item: ItemEntity

    static var parameterSummary: some ParameterSummary { Summary("Remove \(\.$item)") }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let id = item.itemID else { throw IntentFailure.noSuchItem }
        let store = try Intents.registered()
        let (name, listName) = try store.commit { db in
            guard let current = try Item.fetchOne(db, key: id.text), current.isOnList else { throw IntentFailure.noSuchItem }
            var change = ItemChange()
            try ItemWrites.remove(db, id, change: &change)
            return (current.name, try ShoppingList.fetch(db, id: id.listID)?.name ?? "")
        }
        await store.didWrite()
        return .result(dialog: "Removed \(name) from \(listName).")
    }
}

/// What a list still needs, in the app's aisle order, spoken and shown.
struct ShowListIntent: AppIntent {
    static let title: LocalizedStringResource = "Show List"
    static let description = IntentDescription("Lists what is still needed on a list.")

    @Parameter(title: "List", description: "The list open in ShopALotl when none is chosen.") var list: ListEntity?

    static var parameterSummary: some ParameterSummary { Summary("Show \(\.$list)") }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[ItemEntity]> & ProvidesDialog & ShowsSnippetView {
        let snapshot = try Intents.registered().read { db in
            try ListSnapshot.fetch(db, listID: try list?.id ?? Intents.defaultListID(db))
        }
        guard let snapshot else { throw IntentFailure.noSuchList }
        let needed = Layout.sections(snapshot, hidingChecked: true).flatMap(\.rows).map(\.item)
        let name = snapshot.list.name
        let dialog: IntentDialog = switch needed.count {
        case 0: "Nothing is on \(name)."
        case 1: "\(name) has one item: \(needed[0].name)."
        default: "\(name) has \(needed.count) items: \(needed.map(\.name).formatted(.list(type: .and)))."
        }
        return .result(
            value: needed.map { ItemEntity($0, listName: name) },
            dialog: dialog,
            view: ListSnippet(name: name, items: needed)
        )
    }
}

private struct ListSnippet: View {
    let name: String
    let items: [Item]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            if items.isEmpty {
                Text("Nothing on the list")
                    .foregroundStyle(.secondary)
            }
            // A snippet is archived to draw in another process, so its ids must be Encodable, which `ItemID` is not.
            ForEach(items.prefix(12), id: \.id.text) { item in
                HStack {
                    Text(item.name)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    if !item.quantity.isEmpty {
                        Text(item.quantity)
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if items.count > 12 {
                Text("\(items.count - 12) more")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
