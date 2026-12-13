/* Minimal self-hosted lightbox for gallery albums (no third-party code). */
(function () {
  "use strict";
  var links = Array.prototype.slice.call(document.querySelectorAll("a.lightbox"));
  if (!links.length) return;

  var idx = 0, startX = null;
  var box = document.createElement("div");
  box.className = "lb";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Photo viewer");
  box.hidden = true;
  box.innerHTML =
    '<button class="lb-btn lb-close" type="button" aria-label="Close">×</button>' +
    '<button class="lb-btn lb-prev" type="button" aria-label="Previous">‹</button>' +
    '<figure class="lb-fig"><img class="lb-img" alt="" /><figcaption class="lb-count"></figcaption></figure>' +
    '<button class="lb-btn lb-next" type="button" aria-label="Next">›</button>';
  document.body.appendChild(box);

  var img = box.querySelector(".lb-img");
  var count = box.querySelector(".lb-count");

  function show(i) {
    idx = (i + links.length) % links.length;
    img.src = links[idx].href;
    img.alt = (links[idx].querySelector("img") || {}).alt || "";
    count.textContent = (idx + 1) + " / " + links.length;
    var nextImg = new Image();
    nextImg.src = links[(idx + 1) % links.length].href;
  }

  function open(i) {
    show(i);
    box.hidden = false;
    document.documentElement.style.overflow = "hidden";
    box.querySelector(".lb-close").focus();
  }

  function close() {
    box.hidden = true;
    img.removeAttribute("src");
    document.documentElement.style.overflow = "";
    links[idx].focus();
  }

  links.forEach(function (a, i) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      open(i);
    });
  });

  box.querySelector(".lb-close").addEventListener("click", close);
  box.querySelector(".lb-prev").addEventListener("click", function () { show(idx - 1); });
  box.querySelector(".lb-next").addEventListener("click", function () { show(idx + 1); });
  box.addEventListener("click", function (e) {
    if (e.target === box || e.target.classList.contains("lb-fig")) close();
  });

  document.addEventListener("keydown", function (e) {
    if (box.hidden) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") show(idx - 1);
    else if (e.key === "ArrowRight") show(idx + 1);
  });

  box.addEventListener("touchstart", function (e) { startX = e.touches[0].clientX; }, { passive: true });
  box.addEventListener("touchend", function (e) {
    if (startX === null) return;
    var dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
    startX = null;
  });
})();
