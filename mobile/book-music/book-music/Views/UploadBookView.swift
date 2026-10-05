import SwiftUI
import UniformTypeIdentifiers

struct UploadBookView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss

    @State private var title = ""
    @State private var fileURL: URL?
    @State private var fileName: String?
    @State private var showImporter = false
    @State private var isBusy = false
    @State private var errorMessage: String?
    @State private var showDuplicateConfirm = false

    var body: some View {
        Form {
            Section("Kitap") {
                TextField("Kitap adı", text: $title)
                Button {
                    showImporter = true
                } label: {
                    HStack {
                        Text(fileName ?? "Dosya seç…")
                        Spacer()
                        Image(systemName: "folder")
                    }
                }
            }

            if let errorMessage {
                Section {
                    Text(errorMessage)
                        .foregroundStyle(.red)
                        .font(.footnote)
                }
            }

            Section {
                Button {
                    Task { await create(force: false) }
                } label: {
                    if isBusy {
                        ProgressView().frame(maxWidth: .infinity)
                    } else {
                        Text("Create").frame(maxWidth: .infinity)
                    }
                }
                .disabled(isBusy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || fileURL == nil)
            }
        }
        .navigationTitle("Yeni kitap")
        .navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented: $showImporter, allowedContentTypes: allowedContentTypes, allowsMultipleSelection: false) { result in
            switch result {
            case .success(let urls):
                fileURL = urls.first
                fileName = urls.first?.lastPathComponent
                errorMessage = nil
            case .failure(let error):
                errorMessage = error.localizedDescription
            }
        }
        .confirmationDialog("Bu dosya zaten yüklenmiş. Yine de yeni kopya oluşturulsun mu?", isPresented: $showDuplicateConfirm) {
            Button("Yeni kopya oluştur") {
                Task { await create(force: true) }
            }
            Button("Vazgeç", role: .cancel) {}
        }
    }

    private var allowedContentTypes: [UTType] {
        var types: [UTType] = [.plainText, .rtf, .pdf]
        if let docx = UTType(filenameExtension: "docx") {
            types.append(docx)
        }
        if let txt = UTType(filenameExtension: "txt") {
            types.append(txt)
        }
        return types
    }

    private func create(force: Bool) async {
        guard let fileURL else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }
        let repo = BookRepository(session: session)
        do {
            _ = try await repo.uploadBook(
                title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                fileURL: fileURL,
                force: force
            )
            dismiss()
        } catch APIClientError.duplicate {
            showDuplicateConfirm = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
