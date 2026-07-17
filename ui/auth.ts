// Real GitHub OAuth (Auth.js / NextAuth v5). Identity = the verified GitHub login, which
// is what the competition ranks by. Reads AUTH_GITHUB_ID / AUTH_GITHUB_SECRET / AUTH_SECRET
// from the env (see .env.example). trustHost lets it work on Vercel preview URLs.
import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";

export const { handlers, signIn, signOut, auth } = NextAuth({
  trustHost: true,
  providers: [GitHub],
  callbacks: {
    // Carry the GitHub login (handle) onto the session — user.name is the display name.
    async jwt({ token, profile }) {
      if (profile?.login) token.login = profile.login as string;
      return token;
    },
    async session({ session, token }) {
      if (token.login) (session.user as { login?: string }).login = token.login as string;
      return session;
    },
  },
});
