export function BrandLogo({
  height = 30,
  variant = "dark",
  className = "",
}: {
  height?: number;
  variant?: "dark" | "light";
  className?: string;
}) {
  const src = variant === "light" ? "/icons/orfice-logo-light.png" : "/icons/orfice-logo.png";
  return (
    <img
      src={src}
      alt="ORFFICE"
      height={height}
      style={{ height, width: "auto", display: "block" }}
      className={className}
    />
  );
}
