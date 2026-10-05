import SwiftUI

struct ContentView: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        Group {
            if session.isBootstrapping {
                ProgressView("Book Music")
            } else if session.isAuthenticated {
                LibraryView()
            } else {
                LoginView()
            }
        }
    }
}

#Preview {
    ContentView()
        .environment(AppSession())
}
