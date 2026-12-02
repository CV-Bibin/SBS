try {
  const dotenv = await import('dotenv');
  dotenv.default.config({ path: '.env.local' });
  dotenv.default.config();
} catch {
  // Vercel injects env vars automatically
}

export async function verifyRequestAuth(req, res) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Unauthorized: Missing login token. Please sign in.' });
    return null;
  }

  const idToken = match[1].trim();
  const firebaseApiKey =
    process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY;

  if (!firebaseApiKey) {
    res.status(500).json({ error: 'Server misconfiguration: FIREBASE_WEB_API_KEY missing.' });
    return null;
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseApiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session. Sign in again.' });
      return null;
    }

    const data = await verifyRes.json();
    const userRecord = Array.isArray(data?.users) ? data.users[0] : null;
    const email = (userRecord?.email || '').toLowerCase();

    if (!userRecord || !email) {
      res.status(401).json({ error: 'Unauthorized: Account not found.' });
      return null;
    }

    // Enforce team email allowlist if ALLOWED_EMAILS env var is configured
    const rawAllowlist = process.env.ALLOWED_EMAILS || '';
    const allowlist = rawAllowlist
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);

    if (allowlist.length > 0 && !allowlist.includes(email)) {
      res.status(403).json({
        error: `Access denied for ${email}. Contact the admin to be added to the allowlist.`,
      });
      return null;
    }

    return { uid: userRecord.localId, email };
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Authentication check failed.' });
    return null;
  }
}