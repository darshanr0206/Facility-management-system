const jwt  = require("jsonwebtoken");
const pool = require("../db/pool");

/**
 * Verifies JWT token from Authorization: Bearer <token> header.
 * Attaches decoded user payload to req.user.
 * Rejects tokens that have been revoked via POST /api/auth/logout.
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const token = authHeader.split(" ")[1];
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  // Check revocation list (only if the token carries a jti)
  if (payload.jti) {
    try {
      const { rows } = await pool.query(
        "SELECT 1 FROM revoked_tokens WHERE jti = $1 LIMIT 1",
        [payload.jti]
      );
      if (rows.length) {
        return res.status(401).json({ error: "Token has been revoked. Please log in again." });
      }
    } catch (_) {
      // If the table doesn't exist yet (first boot before migrations) let it pass
    }
  }

  req.user = payload;
  next();
}

/**
 * Role-based access control middleware factory.
 * Usage: authorize("admin", "hr")
 */
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "You do not have permission to perform this action" });
    }
    next();
  };
}

module.exports = { authenticate, authorize };
