(() => {
  const site = (window.BabelSite = window.BabelSite || {});
  const ui = (site.ui = site.ui || {});

  ui.initHeroChrome = function initHeroChrome() {
    const hero = document.getElementById("hero-minimal");
    if (!hero) return;

    const reduce = site.shared.reducedMotionQuery();

    let target = 0;
    let current = 0;
    let rafId = 0;
    // Cached so per-scroll computeTarget doesn't pay a layout-flushing read.
    let viewportHeight = window.innerHeight;

    function computeTarget() {
      const scrollY = window.scrollY || 0;
      return Math.min(scrollY / (0.58 * viewportHeight), 1);
    }

    function apply(progress) {
      hero.style.opacity = String(Math.max(0, 1 - 1.14 * progress));
      hero.style.transform = `translate3d(0, ${22 * progress}px, 0) scale(${1 - 0.025 * progress})`;
    }

    function tick() {
      rafId = 0;
      if (reduce?.matches) {
        current = 0;
        hero.style.opacity = "1";
        hero.style.transform = "none";
        return;
      }
      current += 0.16 * (target - current);
      if (Math.abs(target - current) < 0.001) {
        current = target;
        apply(current);
        return;
      }
      apply(current);
      rafId = requestAnimationFrame(tick);
    }

    function onScroll() {
      target = computeTarget();
      if (!rafId) rafId = requestAnimationFrame(tick);
    }

    onScroll();
    apply(current);

    // The tablet intro's text scrim guards the line over the live scene only
    // (styles.css): the hero is is-over-scene while the scene host is ready,
    // and the oval fades with the canvas. Without MutationObserver it stays
    // on, so the line keeps its guard; without a host there is no scene.
    // The footer is marked with it: an upright phone's foot shade follows.
    const host = document.getElementById("home-scene");
    if (host) {
      const footer = document.querySelector(".site-footer");
      const sync = () => {
        const ready = host.classList.contains("is-ready");
        hero.classList.toggle("is-over-scene", ready);
        footer?.classList.toggle("is-over-scene", ready);
      };
      if (typeof window.MutationObserver === "function") {
        new window.MutationObserver(sync).observe(host, {
          attributes: true,
          attributeFilter: ["class"],
        });
        sync();
      } else {
        hero.classList.add("is-over-scene");
      }
    }

    window.addEventListener(
      "resize",
      () => {
        viewportHeight = window.innerHeight;
        onScroll();
      },
      { passive: true },
    );
    window.addEventListener("scroll", onScroll, { passive: true });
    reduce?.addEventListener("change", onScroll);
  };
})();
