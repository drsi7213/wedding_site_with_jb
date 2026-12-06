const unlockForm = document.getElementById("photo-unlock");
const passwordInput = document.getElementById("photo-password");
const unlockStatus = document.getElementById("unlock-status");
const encoder = new TextEncoder();
const galleryVersion = "?v=20261206-3";

async function readEncrypted(path, key, headerLength = 0) {
  const response = await fetch(path + galleryVersion);
  if (!response.ok) throw new Error("Download failed");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const iv = bytes.slice(headerLength, headerLength + 12);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.slice(headerLength + 12));
}

unlockForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = unlockForm.querySelector("button");
  button.disabled = true;
  unlockStatus.textContent = "사진을 여는 중이에요.";
  try {
    const response = await fetch("images/photo-selection/catalog.enc" + galleryVersion);
    if (!response.ok) throw new Error("Download failed");
    const catalog = new Uint8Array(await response.arrayBuffer());
    const password = await crypto.subtle.importKey("raw", encoder.encode(passwordInput.value), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: catalog.slice(0, 16), iterations: 600000, hash: "SHA-256" },
      password, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
    );
    const iv = catalog.slice(16, 28);
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, catalog.slice(28));
    const photos = JSON.parse(new TextDecoder().decode(data));
    passwordInput.value = "";
    initializeGallery(photos, key);
    unlockForm.hidden = true;
    document.getElementById("photo-gallery").hidden = false;
    document.getElementById("selected-only").focus();
  } catch (error) {
    unlockStatus.textContent = error.name === "OperationError"
      ? "비밀번호가 맞지 않아요. 다시 입력해 주세요."
      : "갤러리를 열 수 없어요. 잠시 후 다시 시도해 주세요.";
    passwordInput.select();
  } finally {
    button.disabled = false;
  }
});

function initializeGallery(photos, key) {
  const limit = 20;
  const storageKey = "wd:wedding-photo-selection-20261206";
  const get = (id) => document.getElementById(id);
  const grid = get("photo-grid");
  const filter = get("selected-only");
  const dialog = get("photo-preview");
  const preview = get("preview-image");
  const previewSelect = get("preview-select");
  const status = get("selection-status");
  const exportButton = get("export-selection");
  const selected = new Set();
  let current = null;
  let previewUrl = null;
  let storageAvailable = true;
  get("photo-instructions").textContent = `후보 ${photos.length}장을 크게 보고, 보정할 사진 ${limit}장을 골라요.`;

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (Array.isArray(saved)) {
      saved.filter((id) => photos.some((photo) => photo.id === id))
        .slice(0, limit).forEach((id) => selected.add(id));
    }
  } catch {
    storageAvailable = false;
    status.textContent = "이 브라우저에서 선택을 저장할 수 없어요. 목록을 파일로 저장해 주세요.";
  }

  const name = (photo) => `${photo.camera} · ${photo.file}`;
  const visiblePhotos = () => filter.checked ? photos.filter((photo) => selected.has(photo.id)) : photos;
  const cards = photos.map((photo) => {
    const card = document.createElement("article");
    const open = document.createElement("button");
    const image = document.createElement("img");
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    card.className = "photo-card";
    open.type = "button";
    open.className = "photo-open";
    open.setAttribute("aria-label", `${name(photo)} 크게 보기`);
    image.alt = "";
    image.decoding = "async";
    readEncrypted(photo.thumb, key).then((bytes) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
      image.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
      image.src = url;
    }).catch(() => { image.alt = "미리보기를 불러올 수 없어요"; });
    open.append(image);
    checkbox.type = "checkbox";
    label.append(checkbox, ` ${name(photo)}`);
    card.append(open, label);
    open.addEventListener("click", () => {
      showPhoto(photo);
      dialog.showModal();
    });
    checkbox.addEventListener("change", () => toggle(photo));
    grid.append(card);
    return { photo, card, checkbox };
  });

  function render() {
    get("selection-count").textContent = `${selected.size} / ${limit}장 선택`;
    exportButton.disabled = selected.size === 0;
    get("empty-selection").hidden = !filter.checked || selected.size > 0;
    for (const { photo, card, checkbox } of cards) {
      checkbox.checked = selected.has(photo.id);
      card.classList.toggle("is-selected", checkbox.checked);
      card.hidden = filter.checked && !checkbox.checked;
    }
    if (current) {
      const isSelected = selected.has(current.id);
      previewSelect.setAttribute("aria-pressed", String(isSelected));
      previewSelect.textContent = isSelected ? "선택 취소" : "선택";
      const visible = visiblePhotos();
      const index = visible.indexOf(current);
      get("previous-photo").disabled = index <= 0;
      get("next-photo").disabled = index < 0 || index >= visible.length - 1;
    }
  }

  function toggle(photo) {
    if (selected.has(photo.id)) selected.delete(photo.id);
    else if (selected.size < limit) selected.add(photo.id);
    else {
      status.textContent = "20장을 모두 골랐어요. 다른 사진을 선택하려면 먼저 한 장을 해제해 주세요.";
      render();
      if (dialog.open) previewSelect.textContent = "20장 선택 완료";
      return;
    }
    if (storageAvailable) {
      try {
        localStorage.setItem(storageKey, JSON.stringify([...selected]));
      } catch {
        storageAvailable = false;
      }
    }
    status.textContent = storageAvailable ? "" : "이 브라우저에서 선택을 저장할 수 없어요. 목록을 파일로 저장해 주세요.";
    if (dialog.open && filter.checked && !selected.has(photo.id)) dialog.close();
    render();
  }

  async function showPhoto(photo) {
    current = photo;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.removeAttribute("src");
    preview.alt = name(photo);
    get("preview-name").textContent = name(photo);
    render();
    try {
      const bytes = await readEncrypted(photo.preview, key);
      if (current !== photo || !dialog.open) return;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
      preview.src = previewUrl;
    } catch {
      if (current === photo) preview.alt = "사진을 불러올 수 없어요";
    }
  }

  function step(direction) {
    const visible = visiblePhotos();
    const next = visible[visible.indexOf(current) + direction];
    if (next) showPhoto(next);
  }

  filter.addEventListener("change", render);
  get("close-preview").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    current = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.removeAttribute("src");
  });
  get("previous-photo").addEventListener("click", () => step(-1));
  get("next-photo").addEventListener("click", () => step(1));
  previewSelect.addEventListener("click", () => toggle(current));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  });
  exportButton.addEventListener("click", () => {
    const lines = photos.filter((photo) => selected.has(photo.id))
      .map((photo) => `${photo.camera}\t${photo.file}`);
    const blob = new Blob(["\uFEFF", "카메라\t원본 파일명\r\n", lines.join("\r\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "웨딩-사진-셀렉.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render();
}
