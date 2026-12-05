package main

import (
	"bytes"
	"fmt"
	"io"
	"strings"
	"time"
)

func toWinAnsi(s string) []byte {
	out := make([]byte, 0, len(s))
	for _, r := range s {
		switch {
		case r >= 0x20 && r <= 0x7e:
			out = append(out, byte(r))
		case r >= 0xa0 && r <= 0xff:
			out = append(out, byte(r))
		case r == 0x20ac:
			out = append(out, 0x80)
		case r == 0x2018:
			out = append(out, 0x91)
		case r == 0x2019:
			out = append(out, 0x92)
		case r == 0x201c:
			out = append(out, 0x93)
		case r == 0x201d:
			out = append(out, 0x94)
		case r == 0x2022:
			out = append(out, 0x95)
		case r == 0x2013:
			out = append(out, 0x96)
		case r == 0x2014:
			out = append(out, 0x97)
		case r == '\t':
			out = append(out, ' ')
		case r == '\n' || r == '\r':
			out = append(out, ' ')
		default:
			out = append(out, '?')
		}
	}
	return out
}

func pdfLiteral(s string) string {
	raw := toWinAnsi(s)
	var b bytes.Buffer
	b.Grow(len(raw) + 8)
	b.WriteByte('(')
	for _, c := range raw {
		if c == '\\' || c == '(' || c == ')' {
			b.WriteByte('\\')
		}
		b.WriteByte(c)
	}
	b.WriteByte(')')
	return b.String()
}

func approxTextWidthPt(s string, fontSize float64, bold bool) float64 {
	var units float64
	for _, r := range s {
		switch r {
		case ' ', 'i', 'l', 'I', 'j', '.', ',', ':', ';', '!', '|', '\'', '·':
			units += 0.28
		case 'f', 'r', 't', '(', ')', '-', '/':
			units += 0.34
		case 'm', 'w', 'M', 'W', '%', '@':
			units += 0.82
		default:
			if r >= 'A' && r <= 'Z' {
				units += 0.66
			} else {
				units += 0.53
			}
		}
	}
	if bold {
		units *= 1.05
	}
	return units * fontSize
}

func truncateText(s string, maxPt, fontSize float64, bold bool) string {
	if approxTextWidthPt(s, fontSize, bold) <= maxPt {
		return s
	}
	runes := []rune(s)
	for len(runes) > 1 && approxTextWidthPt(string(runes)+"...", fontSize, bold) > maxPt {
		runes = runes[:len(runes)-1]
	}
	return string(runes) + "..."
}

func wrapLines(s string, maxPt, fontSize float64) []string {
	words := strings.Fields(s)
	if len(words) == 0 {
		return nil
	}
	var lines []string
	cur := words[0]
	for _, w := range words[1:] {
		candidate := cur + " " + w
		if approxTextWidthPt(candidate, fontSize, false) <= maxPt {
			cur = candidate
		} else {
			lines = append(lines, cur)
			cur = w
		}
	}
	return append(lines, cur)
}

func renderQuotationPDF(w io.Writer, q quotationPDFData) error {
	const (
		pageW   = 595.28
		pageH   = 841.89
		marginL = 42.52
		marginR = 552.76
		colQtyR = 377.01
		colPrcR = 464.88
		colSubR = marginR
	)

	issuer := strings.TrimSpace(q.IssuerName)
	if issuer == "" {
		issuer = "Cuenta Propia"
	}
	validity := q.ValidityDays
	if validity <= 0 {
		validity = 15
	}
	dateStr := q.CreatedAt.Format("02/01/2006")
	if q.CreatedAt.IsZero() {
		dateStr = time.Now().Format("02/01/2006")
	}

	var pages []bytes.Buffer
	var cur *bytes.Buffer
	y := pageH - 42.52

	newPage := func() {
		pages = append(pages, bytes.Buffer{})
		cur = &pages[len(pages)-1]
		y = pageH - 42.52
	}
	drawText := func(x, baselineY float64, font string, size float64, r, g, b float64, text string) {
		fmt.Fprintf(cur, "BT /%s %.2f Tf %.3f %.3f %.3f rg 1 0 0 1 %.2f %.2f Tm %s Tj ET\n",
			font, size, r, g, b, x, baselineY, pdfLiteral(text))
	}
	drawRight := func(rightX, baselineY float64, font string, size float64, r, g, b float64, text string) {
		tw := approxTextWidthPt(text, size, font == "F2")
		x := rightX - tw
		if x < marginL {
			x = marginL
		}
		drawText(x, baselineY, font, size, r, g, b, text)
	}
	drawLine := func(x1, y1, x2, y2, width, r, g, b float64) {
		fmt.Fprintf(cur, "%.2f w %.3f %.3f %.3f RG %.2f %.2f m %.2f %.2f l S\n",
			width, r, g, b, x1, y1, x2, y2)
	}
	fillRect := func(x, bottomY, rectW, rectH, r, g, b float64) {
		fmt.Fprintf(cur, "%.3f %.3f %.3f rg %.2f %.2f %.2f %.2f re f\n",
			r, g, b, x, bottomY, rectW, rectH)
	}

	newPage()

	// Encabezado con marca del instalador.
	drawText(marginL, y-16, "F2", 16, 0.071, 0.149, 0.169, truncateText(issuer, 320, 16, true))
	drawRight(marginR, y-15, "F2", 12, 0.039, 0.486, 0.431, "PRESUPUESTO")
	y -= 24

	if phone := strings.TrimSpace(q.IssuerPhone); phone != "" {
		drawText(marginL, y-10, "F1", 10, 0.329, 0.420, 0.439, "Tel: "+phone)
	}
	meta := fmt.Sprintf("Presupuesto #%d - versión %d · %s", q.ID, q.Version, dateStr)
	drawRight(marginR, y-10, "F1", 10, 0.329, 0.420, 0.439, meta)
	y -= 20

	drawLine(marginL, y, marginR, y, 2.0, 0.039, 0.486, 0.431)
	y -= 22

	// Datos del cliente y proyecto.
	if client := strings.TrimSpace(q.ClientName); client != "" {
		drawText(marginL, y-11, "F1", 11, 0.071, 0.149, 0.169, "Cliente: "+client)
		y -= 20
	}
	drawText(marginL, y-11, "F1", 11, 0.071, 0.149, 0.169, "Proyecto: "+q.ProjectName)
	y -= 28

	drawTableHeader := func() {
		fillRect(marginL, y-22, marginR-marginL, 22, 0.894, 0.957, 0.945)
		drawLine(marginL, y, marginR, y, 0.7, 0.816, 0.863, 0.855)
		drawLine(marginL, y-22, marginR, y-22, 0.7, 0.816, 0.863, 0.855)
		drawText(marginL+4, y-15, "F2", 10, 0.071, 0.149, 0.169, "Detalle")
		drawRight(colQtyR-4, y-15, "F2", 10, 0.071, 0.149, 0.169, "Cantidad")
		drawRight(colPrcR-4, y-15, "F2", 10, 0.071, 0.149, 0.169, "P. Unitario")
		drawRight(colSubR-4, y-15, "F2", 10, 0.071, 0.149, 0.169, "Subtotal")
		y -= 22
	}

	drawTableHeader()

	var total int64
	for _, item := range q.Items {
		if y < 100 {
			newPage()
			drawTableHeader()
		}
		total += item.TotalCents
		drawText(marginL+4, y-14, "F1", 10, 0.071, 0.149, 0.169, truncateText(item.Name, 250, 10, false))
		drawRight(colQtyR-4, y-14, "F1", 10, 0.071, 0.149, 0.169, item.Quantity+" "+item.Unit)
		drawRight(colPrcR-4, y-14, "F1", 10, 0.071, 0.149, 0.169, formatCentsARS(item.PriceCents))
		drawRight(colSubR-4, y-14, "F1", 10, 0.071, 0.149, 0.169, formatCentsARS(item.TotalCents))
		y -= 20
		drawLine(marginL, y, marginR, y, 0.6, 0.816, 0.863, 0.855)
	}

	if y < 120 {
		newPage()
		drawTableHeader()
	}
	total += q.LaborCents
	drawText(marginL+4, y-15, "F2", 10, 0.071, 0.149, 0.169, "Mano de obra")
	drawRight(colSubR-4, y-15, "F2", 10, 0.071, 0.149, 0.169, formatCentsARS(q.LaborCents))
	y -= 22
	drawLine(marginL, y, marginR, y, 0.7, 0.816, 0.863, 0.855)

	y -= 28
	drawRight(marginR, y, "F2", 13, 0.071, 0.149, 0.169, "Total: "+formatCentsARS(total))
	y -= 28

	note := fmt.Sprintf("Presupuesto válido por %d días. Los precios de materiales pueden variar sin previo aviso.", validity)
	for _, line := range wrapLines(note, marginR-marginL, 9) {
		drawText(marginL, y, "F1", 9, 0.329, 0.420, 0.439, line)
		y -= 13
	}

	// Ensamblar objetos PDF 1.4 con tabla xref exacta.
	// 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold, 5..: pares (Page, Content).
	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")

	totalObjs := 4 + len(pages)*2
	offsets := make([]int, totalObjs+1)
	writeObj := func(id int, body string) {
		offsets[id] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", id, body)
	}

	var kids []string
	for i := range pages {
		kids = append(kids, fmt.Sprintf("%d 0 R", 5+i*2))
	}

	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	writeObj(2, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(pages)))
	writeObj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
	writeObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

	for i := range pages {
		pageID := 5 + i*2
		contentID := pageID + 1
		writeObj(pageID, fmt.Sprintf(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents %d 0 R >>",
			pageW, pageH, contentID,
		))
		stream := pages[i].Bytes()
		offsets[contentID] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n<< /Length %d >>\nstream\n", contentID, len(stream))
		out.Write(stream)
		out.WriteString("endstream\nendobj\n")
	}

	xrefPos := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", totalObjs+1)
	for id := 1; id <= totalObjs; id++ {
		fmt.Fprintf(&out, "%010d 00000 n \n", offsets[id])
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", totalObjs+1, xrefPos)

	_, err := w.Write(out.Bytes())
	return err
}
