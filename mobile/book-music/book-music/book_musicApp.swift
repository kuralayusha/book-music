import SwiftUI

@main
struct book_musicApp: App {
    @State private var session = AppSession()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environment(session)
                .task {
                    await session.bootstrap()
                }
        }
    }
}
