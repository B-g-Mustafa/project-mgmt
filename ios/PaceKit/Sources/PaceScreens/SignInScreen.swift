import SwiftUI
import PaceCore
import PaceSync
import PaceUI

/// Colours taken from the logo, so the first screen looks like the icon you tapped.
enum Brand {
    static let ink = Color(red: 0.039, green: 0.047, blue: 0.067)       // #0A0C11, the tile
    static let blue = Color(red: 0.18, green: 0.42, blue: 1.0)
    static let violet = Color(red: 0.48, green: 0.24, blue: 1.0)
    static let cyan = Color(red: 0.12, green: 0.84, blue: 0.96)
    static let green = Color(red: 0.08, green: 0.84, blue: 0.55)
    static let yellow = Color(red: 1.0, green: 0.88, blue: 0.18)
}

/// The dark tile with the two colour glows of the logo, one coming in from each opposite corner.
struct BrandBackground: View {
    var body: some View {
        Brand.ink
            .overlay(alignment: .topTrailing) {
                Circle().fill(LinearGradient(colors: [Brand.yellow, Brand.green], startPoint: .topTrailing, endPoint: .bottomLeading))
                    .frame(width: 320, height: 320).blur(radius: 90).opacity(0.5).offset(x: 120, y: -130)
            }
            .overlay(alignment: .bottomLeading) {
                Circle().fill(LinearGradient(colors: [Brand.violet, Brand.cyan], startPoint: .bottomLeading, endPoint: .topTrailing))
                    .frame(width: 360, height: 360).blur(radius: 100).opacity(0.5).offset(x: -140, y: 150)
            }
            .clipped()
            .ignoresSafeArea()
    }
}

struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.98 : 1).opacity(configuration.isPressed ? 0.88 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The first screen: continue with Google, or log in / create an account with email and password.
struct SignInView: View {
    @ObservedObject var model: AppModel
    enum Mode: String, CaseIterable { case login = "Log in", signup = "Create account" }
    enum Field { case email, password }
    enum Busy { case google, email }

    @State private var mode = Mode.login
    @State private var email = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var busy: Busy?
    @State private var error: String?
    @State private var notice: String?
    @FocusState private var focus: Field?

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespaces) }
    private var emailLooksValid: Bool { trimmedEmail.contains("@") && trimmedEmail.contains(".") }            // a light check; the server decides
    private var canSubmit: Bool { busy == nil && emailLooksValid && !password.isEmpty && (mode == .login || password.count >= 8) }

    var body: some View {
        ZStack {
            BrandBackground()
            ScrollView {
                VStack(spacing: 30) {
                    header
                    VStack(spacing: 16) {
                        googleButton
                        orDivider
                        modePicker
                        VStack(spacing: 12) { emailRow; passwordRow }
                        messages
                        submitButton
                    }
                    Text("Your projects stay private to your account and follow you across your devices.")
                        .font(.footnote).multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.45)).padding(.horizontal, 12)
                }
                .padding(.horizontal, 24).padding(.top, 48).padding(.bottom, 32)
                .frame(maxWidth: 440).frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollBounceBehavior(.basedOnSize)
        }
        .preferredColorScheme(.dark)
        .sensoryFeedback(.error, trigger: error)
    }

    // MARK: pieces
    private var header: some View {
        VStack(spacing: 14) {
            Image("PaceLogo", bundle: .module).resizable().scaledToFit().frame(width: 92, height: 92)
                .clipShape(RoundedRectangle(cornerRadius: 21, style: .continuous))
                .shadow(color: Brand.blue.opacity(0.5), radius: 26, y: 10)
                .accessibilityHidden(true)
            Text("Pace").font(.system(size: 40, weight: .bold, design: .rounded)).foregroundStyle(.white)
            Text("Progress that rolls up by itself").font(.subheadline).foregroundStyle(.white.opacity(0.6))
        }
    }

    private var googleButton: some View {
        Button(action: google) {
            HStack(spacing: 12) {
                if busy == .google { ProgressView().tint(.black) }
                else { Image("GoogleG", bundle: .module).resizable().scaledToFit().frame(width: 22, height: 22).accessibilityHidden(true) }
                Text(busy == .google ? "Opening Google…" : "Continue with Google").font(.body.weight(.semibold))
            }
            .frame(maxWidth: .infinity, minHeight: 54).foregroundStyle(.black)
            .background(.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(PressStyle()).disabled(busy != nil)
    }

    private var orDivider: some View {
        HStack(spacing: 12) {
            Rectangle().fill(.white.opacity(0.14)).frame(height: 1)
            Text("or with email").font(.footnote).foregroundStyle(.white.opacity(0.5)).fixedSize()
            Rectangle().fill(.white.opacity(0.14)).frame(height: 1)
        }
        .accessibilityElement(children: .ignore)
    }

    private var modePicker: some View {
        HStack(spacing: 4) {
            ForEach(Mode.allCases, id: \.self) { m in
                Button { mode = m; error = nil; notice = nil } label: {
                    Text(m.rawValue).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 40)
                        .foregroundStyle(mode == m ? .white : .white.opacity(0.55))
                        .background(mode == m ? Color.white.opacity(0.14) : .clear, in: Capsule())
                }
                .buttonStyle(.plain).accessibilityAddTraits(mode == m ? .isSelected : [])
            }
        }
        .padding(4).background(Color.white.opacity(0.06), in: Capsule())
    }

    private func inputRow<Content: View>(icon: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).foregroundStyle(.white.opacity(0.5)).frame(width: 22).accessibilityHidden(true)
            content()
        }
        .padding(.horizontal, 16).frame(height: 54)
        .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.12)))
    }

    private var emailRow: some View {
        inputRow(icon: "envelope") {
            TextField("Email", text: $email, prompt: Text("Email").foregroundStyle(.white.opacity(0.4)))
                #if os(iOS)
                .keyboardType(.emailAddress).textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                #endif
                .foregroundStyle(.white).focused($focus, equals: .email).submitLabel(.next).onSubmit { focus = .password }
        }
    }

    private var passwordRow: some View {
        inputRow(icon: "lock") {
            Group {
                if showPassword { TextField("Password", text: $password, prompt: Text("Password").foregroundStyle(.white.opacity(0.4))) }
                else { SecureField("Password", text: $password, prompt: Text("Password").foregroundStyle(.white.opacity(0.4))) }
            }
            #if os(iOS)
            .textContentType(mode == .signup ? .newPassword : .password).textInputAutocapitalization(.never).autocorrectionDisabled()
            #endif
            .foregroundStyle(.white).focused($focus, equals: .password).submitLabel(.go).onSubmit(submit)
            Button { showPassword.toggle() } label: { Image(systemName: showPassword ? "eye.slash" : "eye").foregroundStyle(.white.opacity(0.5)) }
                .buttonStyle(.plain).accessibilityLabel(showPassword ? "Hide password" : "Show password")
        }
    }

    @ViewBuilder private var messages: some View {
        if mode == .signup && password.count < 8 {
            Text("Use at least 8 characters.").font(.footnote).foregroundStyle(.white.opacity(0.5)).frame(maxWidth: .infinity, alignment: .leading)
        }
        if let notice {
            Label(notice, systemImage: "checkmark.circle.fill").font(.footnote).foregroundStyle(Brand.green).frame(maxWidth: .infinity, alignment: .leading)
        }
        if let error {
            Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Color(red: 1, green: 0.5, blue: 0.5))
                .frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isStaticText)
        }
    }

    private var submitButton: some View {
        Button(action: submit) {
            HStack(spacing: 10) {
                if busy == .email { ProgressView().tint(.white) }
                Text(busy == .email ? "Please wait…" : mode == .login ? "Log in" : "Create account").font(.body.weight(.semibold))
            }
            .frame(maxWidth: .infinity, minHeight: 54).foregroundStyle(.white)
            .background(LinearGradient(colors: [Brand.blue, Brand.violet], startPoint: .topLeading, endPoint: .bottomTrailing).opacity(canSubmit || busy == .email ? 1 : 0.4),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(PressStyle()).disabled(!canSubmit)
    }

    // MARK: actions
    private func submit() {
        guard canSubmit else { return }
        focus = nil
        run(.email) {
            switch mode {
            case .login: try await model.signInWithPassword(email: email, password: password)
            case .signup:
                if try await model.signUp(email: email, password: password) == .confirmEmail {
                    mode = .login; password = ""
                    notice = "Account created. We sent a confirmation link to \(trimmedEmail). Open it, then log in here."
                }
            }
        }
    }

    private func google() {
        guard busy == nil else { return }
        focus = nil
        run(.google) { try await model.signInWithGoogle() }
    }

    private func run(_ kind: Busy, _ work: @escaping () async throws -> Void) {
        busy = kind; error = nil; notice = nil
        Task { @MainActor in
            do { try await work() }
            catch let e as AuthError where e.kind == .cancelled { /* the user closed the Google sheet: nothing to report */ }
            catch { self.error = (error as? AuthError)?.message ?? error.localizedDescription }
            busy = nil
        }
    }
}
