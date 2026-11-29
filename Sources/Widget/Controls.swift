import AppIntents
import SwiftUI
import WidgetKit

/// Opens the app with the add field focused.
struct QuickAddControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.stefan.shopalotl.quick-add") {
            ControlWidgetButton(action: QuickAddIntent()) {
                Label("Quick Add", systemImage: "cart.badge.plus")
            }
        }
        .displayName("Quick Add")
        .description("Open ShopALotl ready to type an item.")
    }
}

/// Puts one chosen staple back on its list without opening the app.
struct StapleControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        AppIntentControlConfiguration(kind: "com.stefan.shopalotl.staple", provider: StapleProvider()) { item in
            ControlWidgetButton(action: AddStapleIntent(item)) {
                Label(item.map { "Add \($0.name)" } ?? "Add Staple", systemImage: "plus.circle")
            }
        }
        .displayName("Add Staple")
        .description("Add an item you buy often to its list.")
        .promptsForUserConfiguration()
    }
}

struct StapleConfiguration: ControlConfigurationIntent {
    static let title: LocalizedStringResource = "Staple"

    @Parameter(title: "Item") var item: ItemEntity?
}

struct StapleProvider: AppIntentControlValueProvider {
    func previewValue(configuration: StapleConfiguration) -> ItemEntity? {
        configuration.item
    }

    func currentValue(configuration: StapleConfiguration) async throws -> ItemEntity? {
        configuration.item
    }
}
