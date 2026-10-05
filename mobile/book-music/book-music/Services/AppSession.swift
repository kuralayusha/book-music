import Foundation
import Observation
import Supabase

@Observable
@MainActor
final class AppSession {
    let client: SupabaseClient
    var isAuthenticated = false
    var isBootstrapping = true
    var accessToken: String?

    init() {
        client = SupabaseClient(
            supabaseURL: AppConfig.supabaseURL,
            supabaseKey: AppConfig.supabasePublishableKey
        )
    }

    func bootstrap() async {
        defer { isBootstrapping = false }
        do {
            let session = try await client.auth.session
            accessToken = session.accessToken
            isAuthenticated = true
        } catch {
            accessToken = nil
            isAuthenticated = false
        }
    }

    func signIn(email: String, password: String) async throws {
        let session = try await client.auth.signIn(email: email, password: password)
        accessToken = session.accessToken
        isAuthenticated = true
    }

    func signOut() async {
        try? await client.auth.signOut()
        accessToken = nil
        isAuthenticated = false
    }

    func refreshTokenIfNeeded() async {
        do {
            let session = try await client.auth.session
            accessToken = session.accessToken
            isAuthenticated = true
        } catch {
            accessToken = nil
            isAuthenticated = false
        }
    }
}
