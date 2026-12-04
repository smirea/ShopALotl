import SwiftUI

/// One item on the list. The whole row is the check target.
struct ItemRowView: View {
    let row: ListRow
    let aisles: [Category]
    let model: ListModel
    var inlineCategory: Category? = nil
    let edit: () -> Void

    private var item: Item { row.item }
    private var isChecked: Bool { item.state == .checked }

    var body: some View {
        Button {
            model.toggle(item.id)
        } label: {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .strikethrough(isChecked)
                        .foregroundStyle(isChecked ? .secondary : .primary)
                    if !item.note.isEmpty {
                        Text(item.note)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 12)
                if !item.quantity.isEmpty || inlineCategory != nil || item.sources.first != nil {
                    HStack(spacing: 8) {
                        if !item.quantity.isEmpty || inlineCategory != nil {
                            VStack(alignment: .trailing, spacing: 2) {
                                if !item.quantity.isEmpty {
                                    Text(item.quantity)
                                        .font(.callout.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.trailing)
                                }
                                if let inlineCategory {
                                    AisleLabel(category: inlineCategory)
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        if let source = item.sources.first {
                            SourceIcon(app: source.app)
                                .opacity(isChecked ? 0.5 : 1)
                        }
                    }
                    .layoutPriority(1)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isChecked ? .isSelected : [])
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) { model.remove(item.id, listAnimates: true) } label: { Label("Remove", systemImage: "trash") }
        }
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            Button(action: edit) { Label("Edit", systemImage: "pencil") }.tint(.accentColor)
        }
        .contextMenu {
            Button(action: edit) { Label("Edit", systemImage: "pencil") }
            Button(role: .destructive) { model.remove(item.id) } label: { Label("Remove", systemImage: "trash") }
            if let placement = row.placement {
                Picker("Aisle", selection: Binding(get: { placement.category }, set: { model.setCategory($0, of: item.id) })) {
                    ForEach(aisles) { Label($0.title, systemImage: $0.symbol).tag($0) }
                }
            }
        }
        .feedback(self)
    }
}

/// Aisle title with its symbol on the right in a shared icon slot so multi-item headers and inline rows align.
struct AisleLabel: View {
    let category: Category

    @ScaledMetric(relativeTo: .subheadline) private var iconWidth: CGFloat = 18

    var body: some View {
        HStack(spacing: 5) {
            Text(category.title)
            Image(systemName: category.symbol)
                .frame(width: iconWidth)
                .accessibilityHidden(true)
        }
    }
}
