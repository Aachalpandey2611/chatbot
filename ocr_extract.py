import sys
import json
from pathlib import Path

try:
    import fitz  # PyMuPDF
    import pytesseract
    from PIL import Image
except ImportError as e:
    sys.stderr.write("Missing OCR dependencies. Please install PyMuPDF, pytesseract, and pillow.\n")
    sys.stderr.write(str(e) + "\n")
    sys.exit(1)


def ocr_pdf(path: Path) -> str:
    doc = fitz.open(path.as_posix())
    texts = []
    for page in doc:
        base_text = page.get_text().strip()
        if base_text:
            texts.append(base_text)
        pix = page.get_pixmap()
        mode = "RGB" if pix.alpha == 0 else "RGBA"
        img = Image.frombytes(mode, [pix.width, pix.height], pix.samples)
        ocr_text = pytesseract.image_to_string(img)
        if ocr_text and ocr_text.strip():
            texts.append(ocr_text.strip())
    return "\n\n".join(texts)


def ocr_image(path: Path) -> str:
    img = Image.open(path.as_posix())
    text = pytesseract.image_to_string(img)
    return text.strip()


def main() -> None:
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: ocr_extract.py <file_path>\n")
        sys.exit(1)

    file_path = Path(sys.argv[1])
    if not file_path.exists():
        sys.stderr.write(f"File not found: {file_path}\n")
        sys.exit(1)

    text = ""
    try:
        if file_path.suffix.lower() == ".pdf":
            text = ocr_pdf(file_path)
        else:
            text = ocr_image(file_path)
    except Exception as e:
        sys.stderr.write(f"OCR error: {e}\n")
        sys.exit(2)

    payload = {"text": text or ""}
    sys.stdout.write(json.dumps(payload))


if __name__ == "__main__":
    main()
