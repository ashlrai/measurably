"use client";

import { ButtonHTMLAttributes, forwardRef } from "react";
import { Loader2 } from "lucide-react";

type LoadingButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
};

const LoadingButton = forwardRef<HTMLButtonElement, LoadingButtonProps>(
  ({ loading, disabled, children, className = "", ...props }, ref) => {
    return (
      <button
        ref={ref}
        disabled={loading || disabled}
        className={`relative inline-flex items-center justify-center gap-2 transition-all duration-200 ${
          loading || disabled ? "opacity-60 cursor-not-allowed" : ""
        } ${className}`}
        {...props}
      >
        {loading && (
          <Loader2 className="h-4 w-4 animate-spin absolute" />
        )}
        <span className={loading ? "invisible" : ""}>{children}</span>
      </button>
    );
  }
);
LoadingButton.displayName = "LoadingButton";

export { LoadingButton };
