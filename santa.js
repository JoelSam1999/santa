// Vercel serverless function: forwards every request from the page to the
// Google Apps Script web app that reads and writes the Google Sheet.
// Set APPS_SCRIPT_URL in Vercel → Project → Settings → Environment Variables.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const url = process.env.APPS_SCRIPT_URL;
  if (!url) {
    return res.status(500).json({ ok: false, error: "This site isn't connected to its Google Sheet yet (APPS_SCRIPT_URL is missing in Vercel)." });
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST.' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body || {}),
      redirect: 'follow',
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch {
      return res.status(502).json({ ok: false, error: "The Google Sheet backend didn't answer properly. Check that the Apps Script is deployed as a web app with access for Anyone." });
    }
    return res.status(200).json(data);
  } catch (e) {
    return res.status(502).json({ ok: false, error: "Couldn't reach the Google Sheet right now. Try again in a moment." });
  }
};
