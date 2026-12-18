(() => {
  if (window.location.pathname !== "/") return;

  const dateParts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const { year, month, day } = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]));
  if (year !== "2026" || month !== "12" || Number(day) < 19) return;

  const layer = document.querySelector("#christmas-snow");
  const toggle = document.querySelector("#christmas-snow-toggle");
  if (!layer || !toggle) return;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let enabled = true;

  function render() {
    toggle.hidden = motion.matches;
    layer.hidden = motion.matches || !enabled;
    toggle.setAttribute("aria-pressed", String(enabled));
    if (layer.hidden || layer.childElementCount) return;

    const count = window.matchMedia("(max-width: 600px)").matches ? 18 : 36;
    const flakes = document.createDocumentFragment();
    for (let index = 0; index < count; index += 1) {
      const flake = document.createElement("span");
      const duration = 9 + Math.random() * 9;
      flake.style.setProperty("--snow-left", `${(index + Math.random()) * 100 / count}%`);
      flake.style.setProperty("--snow-size", `${2 + Math.random() * 4}px`);
      flake.style.setProperty("--snow-opacity", String(0.35 + Math.random() * 0.45));
      flake.style.setProperty("--snow-drift", `${Math.random() * 56 - 28}px`);
      flake.style.setProperty("--snow-duration", `${duration}s`);
      flake.style.setProperty("--snow-delay", `${-Math.random() * duration}s`);
      flakes.append(flake);
    }
    layer.append(flakes);
  }

  toggle.addEventListener("click", () => {
    enabled = !enabled;
    render();
  });
  motion.addEventListener("change", render);
  render();
})();
