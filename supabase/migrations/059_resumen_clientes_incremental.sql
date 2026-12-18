-- La recarga completa de un mes de resumen_clientes_pdv tarda ~6,5 s en diciembre y crece con el mes:
-- pasando los 8 s del statement_timeout de la API (authenticator) falla en silencio y el resumen queda viejo
-- (le paso a Valeria el 17-12: 9.663 filas contra 10.073 reales). Esta version recalcula SOLO los
-- (vendedor, pdv) que vendieron en las fechas cargadas: tarda una fraccion y no crece con el mes.
CREATE OR REPLACE FUNCTION recalcular_resumen_clientes_pdv_dias(p_fechas date[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $fn$
BEGIN
  IF p_fechas IS NULL OR array_length(p_fechas, 1) IS NULL THEN RETURN; END IF;

  LOCK TABLE resumen_clientes_pdv IN SHARE ROW EXCLUSIVE MODE;

  CREATE TEMP TABLE _pares ON COMMIT DROP AS
    SELECT DISTINCT v.vendedor, v.pdv_id
    FROM ventas v
    WHERE v.fecha = ANY (p_fechas) AND v.pdv_id IS NOT NULL AND v.vendedor IS NOT NULL;

  CREATE TEMP TABLE _meses ON COMMIT DROP AS
    SELECT DISTINCT EXTRACT(YEAR FROM f)::INT AS anio, EXTRACT(MONTH FROM f)::INT AS mes FROM unnest(p_fechas) f;

  ANALYZE _pares;
  ANALYZE _meses;

  DELETE FROM resumen_clientes_pdv r
  USING _pares p, _meses m
  WHERE r.anio = m.anio AND r.mes = m.mes AND r.pdv_id = p.pdv_id AND r.vendedor = p.vendedor;

  INSERT INTO resumen_clientes_pdv (anio, mes, pdv_id, vendedor, rubro, equipo, kilos, neto, skus, lineas_compra)
  SELECT m.anio, m.mes, v.pdv_id, v.vendedor, v.rubro, MAX(vd.equipo),
         SUM(v.kilos)::NUMERIC, SUM(v.neto)::NUMERIC, COUNT(DISTINCT v.sku)::INT,
         COUNT(*) FILTER (WHERE v.kilos > 0 OR v.neto > 0)::INT
  FROM _meses m
  JOIN _pares p ON true
  JOIN ventas v ON v.pdv_id = p.pdv_id AND v.vendedor = p.vendedor
               AND v.fecha >= make_date(m.anio, m.mes, 1) AND v.fecha < (make_date(m.anio, m.mes, 1) + interval '1 month')
  LEFT JOIN vendedores vd ON vd.nombre = v.vendedor
  WHERE v.rubro IS NOT NULL
  GROUP BY m.anio, m.mes, v.pdv_id, v.vendedor, v.rubro;
END;
$fn$;
REVOKE EXECUTE ON FUNCTION recalcular_resumen_clientes_pdv_dias(date[]) FROM PUBLIC, anon, authenticated;
