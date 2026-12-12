"use client";
import Link from "next/link";
export default function PasswordRecovery() {
  return (
    <div className="account-recovery">
      <Link href="/forgot-password" className="text-btn">
        نسيتِ كلمة المرور؟
      </Link>
    </div>
  );
}
