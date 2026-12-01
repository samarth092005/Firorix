"""
Generates the Sprint 6-10 evidence fixtures for the representative custom
transaction ZFI_VENDINV (Vendor Invoice Approval).

These files imitate what a customer would hand over: a functional
specification (DOCX), a searchable process description (PDF), a scanned page
(image-only PDF), a field list (XLSX), sample data (CSV) and an SAP GUI-like
screenshot (PNG). All content is fictitious demo data.

Run:  python3 backend/test/fixtures/evidence/generate_fixtures.py
Requires: python-docx, openpyxl, reportlab, Pillow
"""
import csv
import io
import os

from docx import Document
from openpyxl import Workbook
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfgen import canvas

OUT = os.path.dirname(os.path.abspath(__file__))


def font(size):
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def functional_spec_docx():
    d = Document()
    d.add_heading("ZFI_VENDINV - Vendor Invoice Approval", 0)
    d.add_heading("Business purpose", 1)
    d.add_paragraph(
        "Accounts payable clerks capture incoming vendor invoices and submit them for approval. "
        "Approvers review submitted invoices and approve or reject them before payment."
    )
    d.add_heading("User roles", 1)
    t = d.add_table(rows=1, cols=2)
    t.rows[0].cells[0].text = "Role"
    t.rows[0].cells[1].text = "Responsibility"
    for role, resp in [("AP Clerk", "Creates, edits and submits invoices"), ("AP Approver", "Approves or rejects submitted invoices")]:
        r = t.add_row().cells
        r[0].text, r[1].text = role, resp
    d.add_heading("Business rules", 1)
    d.add_paragraph("The invoice amount must be greater than 0.")
    d.add_paragraph("The invoice date must not be in the future.")
    d.add_paragraph("Invoices above 10,000 EUR require a cost center.")
    d.add_paragraph("A rejection must include a reason.")
    d.add_heading("Status lifecycle", 1)
    s = d.add_table(rows=1, cols=2)
    s.rows[0].cells[0].text = "Status"
    s.rows[0].cells[1].text = "Meaning"
    for code, meaning in [("DRAFT", "Captured, not yet submitted"), ("SUBMITTED", "Waiting for approval"),
                          ("APPROVED", "Released for payment"), ("REJECTED", "Returned to the clerk")]:
        r = s.add_row().cells
        r[0].text, r[1].text = code, meaning
    d.add_heading("Screen: Invoice Overview", 1)
    d.add_paragraph("Lists invoices with Invoice Number, Vendor, Amount and Status. "
                    "The Display button opens Invoice Details.")
    d.add_heading("Screen: Invoice Details", 1)
    d.add_paragraph("Shows the invoice header and its line items. Buttons: Submit, Approve, Reject.")
    d.save(os.path.join(OUT, "ZFI_VENDINV_functional_spec.docx"))


def field_list_xlsx():
    wb = Workbook()
    ws = wb.active
    ws.title = "Fields"
    ws.append(["Entity", "Field", "Label", "Type", "Length", "Required"])
    rows = [
        ("VendorInvoice", "InvoiceNumber", "Invoice Number", "String", 20, "Yes"),
        ("VendorInvoice", "VendorId", "Vendor", "String", 10, "Yes"),
        ("VendorInvoice", "VendorName", "Vendor Name", "String", 80, "No"),
        ("VendorInvoice", "InvoiceDate", "Invoice Date", "Date", None, "Yes"),
        ("VendorInvoice", "Amount", "Amount", "Decimal(13,2)", None, "Yes"),
        ("VendorInvoice", "Currency", "Currency", "String", 3, "Yes"),
        ("VendorInvoice", "CostCenter", "Cost Center", "String", 10, "No"),
        ("VendorInvoice", "Status", "Status", "String", 10, "Yes"),
        ("InvoiceItem", "ItemNo", "Item", "Integer", None, "Yes"),
        ("InvoiceItem", "Description", "Description", "String", 120, "Yes"),
        ("InvoiceItem", "Quantity", "Quantity", "Decimal(13,3)", None, "Yes"),
        ("InvoiceItem", "UnitPrice", "Unit Price", "Decimal(13,2)", None, "Yes"),
        ("InvoiceItem", "GLAccount", "G/L Account", "String", 10, "No"),
    ]
    for r in rows:
        ws.append(list(r))
    wb.save(os.path.join(OUT, "ZFI_VENDINV_field_list.xlsx"))


def sample_csv():
    rows = [
        ["InvoiceNumber", "VendorId", "VendorName", "InvoiceDate", "Amount", "Currency", "CostCenter", "Status"],
        ["INV-2026-0001", "V1000", "Nordwind Office Supplies GmbH", "2026-10-02", "1250.00", "EUR", "", "DRAFT"],
        ["INV-2026-0002", "V1001", "Alpine Logistics AG", "2026-10-05", "18400.00", "EUR", "CC4100", "SUBMITTED"],
        ["INV-2026-0003", "V1002", "Bayside Facility Services Ltd", "2026-10-07", "980.50", "EUR", "", "APPROVED"],
        ["INV-2026-0004", "V1003", "Kestrel IT Consulting", "2026-10-11", "12500.00", "EUR", "CC2200", "SUBMITTED"],
        ["INV-2026-0005", "V1000", "Nordwind Office Supplies GmbH", "2026-10-14", "310.20", "EUR", "", "REJECTED"],
    ]
    with open(os.path.join(OUT, "ZFI_VENDINV_sample_invoices.csv"), "w", newline="") as f:
        csv.writer(f).writerows(rows)


def process_pdf():
    path = os.path.join(OUT, "ZFI_VENDINV_process_description.pdf")
    doc = SimpleDocTemplate(path, pagesize=A4, compress=1)
    styles = getSampleStyleSheet()
    story = [
        Paragraph("Vendor Invoice Approval - Process Description", styles["Title"]),
        Paragraph("Step 1: The AP Clerk creates the invoice in status DRAFT.", styles["Normal"]),
        Paragraph("Step 2: The AP Clerk submits the invoice. The status changes to SUBMITTED.", styles["Normal"]),
        Paragraph("Step 3: The AP Approver approves the invoice (status APPROVED) or rejects it with a reason "
                  "(status REJECTED).", styles["Normal"]),
        Spacer(1, 12),
        Paragraph("Approval thresholds", styles["Heading2"]),
        Table([["Amount (EUR)", "Approver"], ["up to 10,000", "AP Approver"], ["above 10,000", "AP Approver, cost center mandatory"]]),
    ]
    doc.build(story)


def scanned_pdf():
    img = Image.new("RGB", (1240, 600), "white")
    d = ImageDraw.Draw(img)
    d.text((60, 60), "Scanned note from the AP team", fill="black", font=font(40))
    d.text((60, 160), "Rejected invoices must keep the rejection reason.", fill="black", font=font(32))
    d.text((60, 220), "The currency is always EUR for domestic vendors.", fill="black", font=font(32))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    path = os.path.join(OUT, "ZFI_VENDINV_scanned_note.pdf")
    c = canvas.Canvas(path, pagesize=A4)
    from reportlab.lib.utils import ImageReader
    c.drawImage(ImageReader(io.BytesIO(buf.getvalue())), 30, 450, width=540, height=261)
    c.showPage()
    c.save()


def screenshot_png():
    img = Image.new("RGB", (1000, 560), (235, 240, 245))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 1000, 40], fill=(31, 78, 121))
    d.text((12, 10), "ZFI_VENDINV  Invoice Details", fill="white", font=font(18))
    fields = [("Invoice Number", "INV-2026-0002"), ("Vendor", "V1001"), ("Invoice Date", "05.10.2026"),
              ("Amount", "18,400.00"), ("Currency", "EUR"), ("Cost Center", "CC4100"), ("Status", "SUBMITTED")]
    y = 70
    for label, value in fields:
        d.text((30, y), label, fill="black", font=font(16))
        d.rectangle([220, y - 4, 520, y + 22], outline=(120, 120, 120), fill="white")
        d.text((228, y), value, fill="black", font=font(16))
        y += 40
    for i, label in enumerate(["Submit", "Approve", "Reject"]):
        x = 30 + i * 140
        d.rectangle([x, 380, x + 120, 414], outline=(31, 78, 121), fill=(220, 230, 242))
        d.text((x + 22, 388), label, fill=(31, 78, 121), font=font(16))
    img.save(os.path.join(OUT, "ZFI_VENDINV_invoice_details.png"))


if __name__ == "__main__":
    functional_spec_docx()
    field_list_xlsx()
    sample_csv()
    process_pdf()
    scanned_pdf()
    screenshot_png()
    print("fixtures written to", OUT)
