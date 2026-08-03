#!/usr/bin/env python3
from __future__ import annotations

import argparse
from datetime import datetime
from pathlib import Path
import os
import sys

from openpyxl import load_workbook
from openpyxl.chart import BarChart
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.reference import Reference
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.workbook.defined_name import DefinedName


STATUS_CONFIG = [
    ("Completed", "مكتمل", "تم إنهاء التركيب", "70AD47"),
    ("Partially Completed", "مكتمل جزئياً", "تم تنفيذ جزء من العمل ويحتاج متابعة", "FFD966"),
    ("Scheduled", "مجدول", "تم تحديد موعد التركيب", "5B9BD5"),
    ("Rescheduled", "أعيدت جدولته", "تم تعديل الموعد", "9DC3E6"),
    ("Assigned", "مسند", "تم إسناد الطلب للفريق", "A9D18E"),
    ("Pick Up Requested", "طلب استلام", "تم طلب استلام الجهاز", "ED7D31"),
    ("Ready To Pickup", "جاهز للاستلام", "الجهاز جاهز للاستلام", "F4B183"),
    ("Shipped", "تم الشحن", "تم شحن الجهاز", "C9B1E6"),
    ("Waiting Customer Confirmation", "بانتظار تأكيد العميل", "يلزم تأكيد العميل", "FFE699"),
    ("Return Request", "طلب إرجاع", "يوجد طلب إرجاع يحتاج معالجة", "F8CBAD"),
    ("Canceled", "ملغي", "تم إلغاء الطلب", "E7E6E6"),
]

HEADERS = [
    "SO ID",
    "WO ID",
    "Completed within SLA",
    "Completed Exceed SLA",
    "Customer",
    "Email",
    "Phone",
    "Date",
    "Month",
    "Pickup date",
    "Installation date",
    "Status",
    "Bundled Items",
    "Shipping City",
    "Shipping Address",
    "Devices",
    "Courier",
    "Courier number",
    "chat message",
]

COLUMN_WIDTHS = {
    "A": 15,
    "B": 15,
    "C": 20,
    "D": 20,
    "E": 24,
    "F": 29,
    "G": 17,
    "H": 20,
    "I": 13,
    "J": 18,
    "K": 18,
    "L": 29,
    "M": 14,
    "N": 18,
    "O": 64,
    "P": 76,
    "Q": 20,
    "R": 19,
    "S": 46,
}

NAVY = "17365D"
BLUE = "1F4E78"
LIGHT_BLUE = "D9EAF7"
WHITE = "FFFFFF"
LIGHT_BORDER = Side(style="thin", color="D9E2F3")
GENERATED_SHEETS = ("Dashboard", "Lists")


def parse_date(value):
    if not isinstance(value, str):
        return value
    for fmt in ("%d-%m-%Y %H:%M:%S", "%d-%m-%Y"):
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            pass
    return value


def formula_text(value):
    return str(value).replace('"', '""')


def style_title(cell, size=14):
    cell.font = Font(name="Arial", size=size, bold=True, color=WHITE)
    cell.fill = PatternFill("solid", fgColor=NAVY)
    cell.alignment = Alignment(horizontal="center", vertical="center")


def style_section(cell):
    cell.font = Font(name="Arial", size=11, bold=True, color=WHITE)
    cell.fill = PatternFill("solid", fgColor=BLUE)
    cell.alignment = Alignment(horizontal="center", vertical="center")
    cell.border = Border(
        left=LIGHT_BORDER, right=LIGHT_BORDER, top=LIGHT_BORDER, bottom=LIGHT_BORDER
    )


def style_body(cell, horizontal="center"):
    cell.font = Font(name="Arial", size=10)
    cell.alignment = Alignment(horizontal=horizontal, vertical="center")
    cell.border = Border(
        left=LIGHT_BORDER, right=LIGHT_BORDER, top=LIGHT_BORDER, bottom=LIGHT_BORDER
    )


def build_work_orders_sheet(ws, status_config):
    ws.title = "Work Orders"
    ws.sheet_view.showGridLines = False
    ws.freeze_panes = "E2"
    ws.auto_filter.ref = f"A1:S{ws.max_row}"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:1"

    for column, width in COLUMN_WIDTHS.items():
        ws.column_dimensions[column].width = width
    for column in range(20, ws.max_column + 1):
        ws.column_dimensions[ws.cell(1, column).column_letter].hidden = True

    for cell in ws[1][:19]:
        style_title(cell, size=10)
    ws.row_dimensions[1].height = 28

    for row in range(2, ws.max_row + 1):
        for column in (8, 10, 11):
            cell = ws.cell(row, column)
            cell.value = parse_date(cell.value)
            if isinstance(cell.value, datetime):
                cell.number_format = "dd-mm-yyyy hh:mm"
        for column in (15, 16, 19):
            ws.cell(row, column).alignment = Alignment(
                horizontal="left", vertical="top", wrap_text=True
            )
        ws.cell(row, 12).alignment = Alignment(horizontal="center", vertical="center")

    ws.tables.clear()
    ws.data_validations.dataValidation = []
    ws.conditional_formatting._cf_rules.clear()

    table = Table(displayName="WorkOrdersTable", ref=f"A1:S{ws.max_row}")
    table.tableStyleInfo = TableStyleInfo(
        name="TableStyleMedium2",
        showFirstColumn=False,
        showLastColumn=False,
        showRowStripes=True,
        showColumnStripes=False,
    )
    ws.add_table(table)

    status_validation = DataValidation(
        type="list",
        formula1="=StatusOptions",
        allow_blank=False,
    )
    status_validation.error = "اختر حالة صحيحة من القائمة."
    status_validation.errorTitle = "حالة غير معتمدة"
    status_validation.prompt = "اختر إحدى حالات أوامر العمل المعتمدة."
    status_validation.promptTitle = "حالة أمر العمل"
    status_validation.showErrorMessage = True
    status_validation.showInputMessage = True
    ws.add_data_validation(status_validation)
    status_validation.add(f"L2:L{ws.max_row + 1000}")

    for status, _, _, color in status_config:
        escaped_status = formula_text(status)
        ws.conditional_formatting.add(
            f"A2:S{ws.max_row}",
            FormulaRule(
                formula=[f'$L2="{escaped_status}"'],
                fill=PatternFill("solid", fgColor=color),
            ),
        )
    ws.conditional_formatting.add(
        f"C2:C{ws.max_row}",
        FormulaRule(
            formula=['C2="Yes"'],
            fill=PatternFill("solid", fgColor="C6E0B4"),
        ),
    )
    ws.conditional_formatting.add(
        f"D2:D{ws.max_row}",
        FormulaRule(
            formula=['D2="Yes"'],
            fill=PatternFill("solid", fgColor="F8CBAD"),
        ),
    )


def build_lists_sheet(wb, status_config):
    ws = wb.create_sheet("Lists")
    ws.append(["Status", "Arabic label", "Description"])
    for status, arabic, description, _ in status_config:
        ws.append([status, arabic, description])
    if "StatusOptions" in wb.defined_names:
        del wb.defined_names["StatusOptions"]
    wb.defined_names.add(
        DefinedName(
            "StatusOptions",
            attr_text=f"'Lists'!$A$2:$A${len(status_config) + 1}",
        )
    )
    ws.sheet_state = "hidden"


def add_kpi(ws, cell_range, label, formula, color):
    ws.merge_cells(cell_range)
    cell = ws[cell_range.split(":")[0]]
    cell.value = f"={formula}"
    cell.font = Font(name="Arial", size=18, bold=True, color=WHITE)
    cell.fill = PatternFill("solid", fgColor=color)
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    cell.border = Border(
        left=LIGHT_BORDER, right=LIGHT_BORDER, top=LIGHT_BORDER, bottom=LIGHT_BORDER
    )
    row = ws[cell_range.split(":")[1]].row + 1
    start_column = ws[cell_range.split(":")[0]].column
    end_column = ws[cell_range.split(":")[1]].column
    ws.merge_cells(
        start_row=row,
        start_column=start_column,
        end_row=row,
        end_column=end_column,
    )
    label_cell = ws.cell(row, start_column)
    label_cell.value = label
    label_cell.font = Font(name="Arial", size=11, bold=True, color=WHITE)
    label_cell.fill = PatternFill("solid", fgColor=color)
    label_cell.alignment = Alignment(horizontal="center", vertical="center")


def build_dashboard_sheet(wb, data_ws, status_config):
    ws = wb.create_sheet("Dashboard", 0)
    ws.sheet_view.rightToLeft = True
    ws.sheet_view.showGridLines = False
    for column, width in {
        "A": 18,
        "B": 18,
        "C": 4,
        "D": 18,
        "E": 18,
        "F": 4,
        "G": 18,
        "H": 18,
        "I": 4,
        "J": 18,
        "K": 18,
        "L": 4,
        "M": 18,
        "N": 18,
    }.items():
        ws.column_dimensions[column].width = width

    ws.merge_cells("A1:N2")
    ws["A1"] = "لوحة متابعة أوامر التركيب"
    style_title(ws["A1"], size=18)
    ws.row_dimensions[1].height = 27
    ws.row_dimensions[2].height = 27

    ws.merge_cells("A3:N3")
    ws["A3"] = (
        f"تم تجهيز {data_ws.max_row - 1:,} أمر عمل. استخدم ورقة Work Orders "
        "للتصفية والبحث والتحديث من القائمة المنسدلة في عمود Status."
    )
    ws["A3"].font = Font(name="Arial", size=10, color="404040")
    ws["A3"].fill = PatternFill("solid", fgColor="EAF2F8")
    ws["A3"].alignment = Alignment(horizontal="center", vertical="center")

    add_kpi(ws, "A5:B6", "إجمالي أوامر العمل", "COUNTA('Work Orders'!$B:$B)-1", "1F4E78")
    add_kpi(ws, "D5:E6", "المكتملة", "COUNTIF('Work Orders'!$L:$L,\"Completed\")", "70AD47")
    add_kpi(
        ws,
        "G5:H6",
        "الحالات النشطة",
        "COUNTA('Work Orders'!$B:$B)-1-COUNTIF('Work Orders'!$L:$L,\"Completed\")-COUNTIF('Work Orders'!$L:$L,\"Canceled\")",
        "5B9BD5",
    )
    add_kpi(ws, "J5:K6", "الملغاة", "COUNTIF('Work Orders'!$L:$L,\"Canceled\")", "A5A5A5")
    add_kpi(ws, "M5:N6", "ضمن SLA", "COUNTIF('Work Orders'!$C:$C,\"Yes\")", "548235")

    ws.merge_cells("A9:G9")
    ws["A9"] = "ملخص الحالات"
    style_section(ws["A9"])
    headers = ["الحالة", "الوصف", "العدد", "النسبة"]
    for index, header in enumerate(headers, start=1):
        cell = ws.cell(10, index)
        cell.value = header
        style_section(cell)
    ws.column_dimensions["A"].width = 24
    ws.column_dimensions["B"].width = 40
    ws.column_dimensions["C"].width = 14
    ws.column_dimensions["D"].width = 14

    first_status_row = 11
    last_status_row = first_status_row + len(status_config) - 1
    total_row = last_status_row + 1
    for row, (status, arabic, description, color) in enumerate(
        status_config, start=first_status_row
    ):
        escaped_status = formula_text(status)
        values = [
            arabic,
            description,
            f'=COUNTIF(\'Work Orders\'!$L:$L,"{escaped_status}")',
            f"=C{row}/$C${total_row}",
        ]
        for column, value in enumerate(values, start=1):
            cell = ws.cell(row, column)
            cell.value = value
            style_body(cell, horizontal="right" if column in (1, 2) else "center")
            if column == 1:
                cell.fill = PatternFill("solid", fgColor=color)
                cell.font = Font(name="Arial", size=10, bold=True)
        ws.cell(row, 4).number_format = "0.0%"
    ws.cell(total_row, 2).value = "الإجمالي"
    ws.cell(total_row, 3).value = f"=SUM(C{first_status_row}:C{last_status_row})"
    ws.cell(total_row, 4).value = f"=SUM(D{first_status_row}:D{last_status_row})"
    for cell in ws[total_row][1:4]:
        style_section(cell)
    ws.cell(total_row, 4).number_format = "0.0%"

    chart = BarChart()
    chart.title = "توزيع الحالات"
    chart.y_axis.title = "الحالة"
    chart.x_axis.title = "عدد الأوامر"
    chart.style = 10
    chart.height = 8.5
    chart.width = 16
    data = Reference(ws, min_col=3, min_row=10, max_row=last_status_row)
    categories = Reference(
        ws, min_col=1, min_row=first_status_row, max_row=last_status_row
    )
    chart.add_data(data, titles_from_data=True)
    chart.set_categories(categories)
    chart.legend = None
    chart.dLbls = DataLabelList()
    chart.dLbls.showVal = True
    ws.add_chart(chart, "F10")

    notes_header_row = max(26, total_row + 4)
    ws.merge_cells(
        start_row=notes_header_row, start_column=6, end_row=notes_header_row, end_column=14
    )
    ws.cell(notes_header_row, 6).value = "ملاحظات الاستخدام"
    style_section(ws.cell(notes_header_row, 6))
    notes = [
        "استخدم السهم الموجود في رؤوس الأعمدة داخل Work Orders للبحث والتصفية.",
        "يمكن تعديل الحالة من القائمة المنسدلة في عمود Status فقط لضمان توحيد القيم.",
        "تم تحويل أعمدة التاريخ إلى قيم زمنية فعلية لتعمل التصفية والترتيب بشكل صحيح.",
        "الألوان في ورقة البيانات تتغير تلقائياً حسب حالة أمر العمل.",
    ]
    for row, note in enumerate(notes, start=notes_header_row + 1):
        ws.merge_cells(start_row=row, start_column=6, end_row=row, end_column=14)
        ws.cell(row, 6).value = f"• {note}"
        ws.cell(row, 6).alignment = Alignment(horizontal="right", vertical="center")
        ws.cell(row, 6).font = Font(name="Arial", size=10)

    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.page_setup.orientation = "landscape"


def find_latest_workbook(directory):
    candidates = [
        path
        for path in directory.glob("*.xlsx")
        if not path.name.startswith("~$")
        and ".backup" not in path.stem
        and ".tmp" not in path.stem
    ]
    if not candidates:
        raise RuntimeError("No Excel workbook was found in the current directory.")
    return max(candidates, key=lambda path: path.stat().st_mtime)


def find_data_sheet(wb):
    for ws in wb.worksheets:
        actual_headers = [ws.cell(1, column).value for column in range(1, 20)]
        if actual_headers == HEADERS:
            return ws
    raise RuntimeError("No worksheet with the expected work-order headers was found.")


def get_status_config(data_ws):
    configured = {status: item for item in STATUS_CONFIG for status in [item[0]]}
    actual_statuses = []
    for row in range(2, data_ws.max_row + 1):
        value = data_ws.cell(row, 12).value
        if value not in (None, "") and value not in actual_statuses:
            actual_statuses.append(value)
    unknown = [status for status in actual_statuses if status not in configured]
    if unknown:
        print("Detected additional statuses: " + ", ".join(map(str, unknown)))
    return STATUS_CONFIG + [
        (str(status), str(status), "حالة إضافية موجودة في ملف المصدر", "D9EAD3")
        for status in unknown
    ]


def enhance_workbook(source, output):
    wb = load_workbook(source)
    data_ws = find_data_sheet(wb)
    actual_headers = [data_ws.cell(1, column).value for column in range(1, 20)]
    if actual_headers != HEADERS:
        raise RuntimeError("Unexpected export headers; refusing to modify the workbook.")

    for sheet_name in GENERATED_SHEETS:
        if sheet_name in wb.sheetnames:
            del wb[sheet_name]

    status_config = get_status_config(data_ws)
    build_lists_sheet(wb, status_config)
    build_work_orders_sheet(data_ws, status_config)
    build_dashboard_sheet(wb, data_ws, status_config)
    wb.active = 0
    wb.calculation.calcMode = "auto"
    wb.calculation.fullCalcOnLoad = True
    wb.calculation.forceFullCalc = True
    temp_workbook = output.with_name(f"{output.stem}.enhanced.tmp.xlsx")
    wb.save(temp_workbook)
    os.replace(temp_workbook, output)
    print(f"Enhanced workbook: {output}")
    print(f"Work orders: {data_ws.max_row - 1:,}")
    print(f"Supported statuses: {len(status_config)}")


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Enhance a work-orders Excel export in place. If no file is given, "
            "the newest xlsx file in the current directory is used."
        )
    )
    parser.add_argument(
        "workbook",
        nargs="?",
        type=Path,
        help="Excel workbook to enhance. Defaults to the newest xlsx file.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Optional output path. By default, the uploaded workbook is updated in place.",
    )
    return parser.parse_args()


def main():
    args = parse_args()
    source = args.workbook or find_latest_workbook(Path.cwd())
    output = args.output or source
    if not source.exists():
        raise RuntimeError(f"Workbook does not exist: {source}")
    enhance_workbook(source.resolve(), output.resolve())


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)
