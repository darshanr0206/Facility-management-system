const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate } = require("../middleware/auth");
const { validate } = require("../middleware/error");

const router = express.Router();

// ─── POST /api/auth/login ──────────────────────────────────────────────────
router.post(
  "/login",
  [
    body("email").isEmail().normalizeEmail().withMessage("Valid email required"),
    body("password").notEmpty().withMessage("Password required"),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { email, password, role } = req.body;

      const { rows } = await pool.query(
        "SELECT id, name, email, password_hash, role, is_active, created_at FROM users WHERE email = $1 AND is_active = TRUE",
        [email]
      );

      if (!rows.length) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      const user = rows[0];
      const passwordMatch = await bcrypt.compare(password, user.password_hash);
      if (!passwordMatch) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      // Optionally validate selected role matches the user's actual role
      if (role && user.role !== role) {
        return res.status(403).json({
          error: `Your account does not have the '${role}' role. You are registered as '${user.role}'.`,
        });
      }

      // For technician accounts, embed the linked employee_id in the JWT so that
      // /api/employee/* routes can read it directly from req.user without a DB round-trip.
      let employeeId = null;
      if (user.role === "technician") {
        const { rows: empRows } = await pool.query(
          "SELECT id FROM employees WHERE user_id = $1 LIMIT 1",
          [user.id]
        );
        employeeId = empRows.length ? empRows[0].id : null;
      }

      const jti = uuidv4();
      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role, name: user.name, employee_id: employeeId, jti },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
      );

      res.json({
        token,
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/auth/me ─────────────────────────────────────────────────────
router.get("/me", authenticate, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, email, role, created_at FROM users WHERE id = $1",
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "User not found" });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/auth/change-password ───────────────────────────────────────
router.post(
  "/change-password",
  authenticate,
  [
    body("currentPassword").notEmpty(),
    body("newPassword").isLength({ min: 8 }).withMessage("Password must be at least 8 characters"),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;

      const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
      // FIX [AUTH-1]: Guard against deactivated/deleted user whose JWT is still valid.
      if (!rows.length) return res.status(404).json({ error: "User account not found" });
      const match = await bcrypt.compare(currentPassword, rows[0].password_hash);
      if (!match) return res.status(401).json({ error: "Current password is incorrect" });

      // FIX [AUTH-2]: Prevent trivial re-use of the same password.
      const samePassword = await bcrypt.compare(newPassword, rows[0].password_hash);
      if (samePassword)
        return res.status(400).json({ error: "New password must be different from your current password" });

      const hash = await bcrypt.hash(newPassword, 12);
      // users has updated_at; the set_updated_at trigger fires automatically on UPDATE.
      await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, req.user.id]);

      res.json({ message: "Password updated successfully" });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /api/auth/logout ────────────────────────────────────────────────
// Revokes the current JWT by storing its jti in the blocklist.
router.post("/logout", authenticate, async (req, res, next) => {
  try {
    const { jti, exp, id } = req.user;
    if (jti && exp) {
      const expiresAt = new Date(exp * 1000).toISOString();
      await pool.query(
        `INSERT INTO revoked_tokens (jti, user_id, expires_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (jti) DO NOTHING`,
        [jti, id, expiresAt]
      );
      // Prune tokens that have already naturally expired (housekeeping)
      await pool.query(`DELETE FROM revoked_tokens WHERE expires_at < NOW()`);
    }
    res.json({ message: "Logged out successfully" });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
