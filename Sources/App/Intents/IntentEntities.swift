import AppIntents
import Foundation
import GRDB

/// A list, for Shortcuts and Siri to name.
struct ListEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "List")
    static let defaultQuery = ListQuery()

    let id: String
    @Property(title: "Name") var name: String

    init(_ list: ShoppingList) {
        id = list.id
        name = list.name
    }

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct ListQuery: EntityStringQuery {
    @MainActor
    func entities(for identifiers: [String]) async throws -> [ListEntity] {
        try lists().filter { identifiers.contains($0.id) }
    }

    @MainActor
    func entities(matching string: String) async throws -> [ListEntity] {
        try lists().filter { $0.name.localizedStandardContains(string) }
    }

    @MainActor
    func suggestedEntities() async throws -> [ListEntity] {
        try lists()
    }

    @MainActor
    private func lists() throws -> [ListEntity] {
        try Intents.registered().read { try ShoppingList.fetchAll($0) }.map(ListEntity.init)
    }
}

/// An item a list remembers, on the list or off it, for Shortcuts and Siri to check off, remove, or add again.
struct ItemEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Item")
    static let defaultQuery = ItemQuery()

    /// The row id, `<listId>/<nameKey>`.
    let id: String
    @Property(title: "Name") var name: String
    @Property(title: "Quantity") var quantity: String
    @Property(title: "List") var listName: String
    @Property(title: "Checked") var isChecked: Bool
    @Property(title: "On the List") var isOnList: Bool

    init(_ item: Item, listName: String) {
        id = item.id.text
        name = item.name
        quantity = item.quantity
        self.listName = listName
        isChecked = item.state == .checked
        isOnList = item.isOnList
    }

    var itemID: ItemID? { ItemID(text: id) }

    var displayRepresentation: DisplayRepresentation {
        let title = quantity.isEmpty ? name : "\(quantity) \(name)"
        return DisplayRepresentation(title: "\(title)", subtitle: "\(listName)")
    }

    /// The rows with these ids whose list still exists. Here rather than in `ItemQuery`, where `Item` names the
    /// query's own associated type.
    static func find(_ ids: [String], in db: Database) throws -> [ItemEntity] {
        let names = Dictionary(uniqueKeysWithValues: try ShoppingList.fetchAll(db).map { ($0.id, $0.name) })
        return try ids.compactMap { id in
            guard let item = try Item.fetchOne(db, key: id), let listName = names[item.id.listID] else { return nil }
            return ItemEntity(item, listName: listName)
        }
    }

    /// Every item on any list, the open list first, then the rest of what the lists remember, most bought first: what
    /// Siri matches a spoken name against and what Shortcuts offers to pick from.
    @MainActor
    static func all(_ db: Database) throws -> [ItemEntity] {
        let lists = try ShoppingList.fetchAll(db)
        let names = Dictionary(uniqueKeysWithValues: lists.map { ($0.id, $0.name) })
        let open = try Intents.defaultListID(db)
        let items = try Item.readable(db, sql: "SELECT * FROM items").filter { names[$0.id.listID] != nil }
        func rank(_ item: Item) -> Int {
            switch item.state {
            case .needed: 0
            case .checked: 1
            case .off: 2
            }
        }
        return items.sorted { a, b in
            if rank(a) != rank(b) { return rank(a) < rank(b) }
            if (a.id.listID == open) != (b.id.listID == open) { return a.id.listID == open }
            if a.bought.count != b.bought.count { return a.bought.count > b.bought.count }
            return a.name.localizedStandardCompare(b.name) == .orderedAscending
        }
        .map { ItemEntity($0, listName: names[$0.id.listID] ?? "") }
    }
}

struct ItemQuery: EntityStringQuery {
    @MainActor
    func entities(for identifiers: [String]) async throws -> [ItemEntity] {
        try Intents.registered().read { try ItemEntity.find(identifiers, in: $0) }
    }

    /// Matches as the add field does: by name key, so "creme fraiche" finds Crème Fraîche.
    @MainActor
    func entities(matching string: String) async throws -> [ItemEntity] {
        guard let typed = NameKey(string) else { return [] }
        return try Intents.registered().read(ItemEntity.all).filter { entity in
            entity.itemID.map { $0.key.text.contains(typed.text) } ?? false
        }
    }

    @MainActor
    func suggestedEntities() async throws -> [ItemEntity] {
        Array(try Intents.registered().read(ItemEntity.all).prefix(100))
    }
}
