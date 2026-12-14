"""Indicadores e conferências dos demonstrativos do setor público (Lei 4.320/64, MCASP, PCASP).

Tudo aqui é cálculo determinístico sobre os valores extraídos pela IA (ou corrigidos pelo contador):
a IA lê os documentos, mas quem calcula e confere é o código. Valor ausente fica None e a regra
que depende dele aparece como "não verificado", nunca é estimada.
"""
from math import isfinite

# Campos extraídos por demonstrativo: (chave, rótulo). A ordem é a da tela "Valores extraídos".
FIELDS: dict[str, tuple[str, list[tuple[str, str]]]] = {
    "orcamentario": ("Balanço Orçamentário", [
        ("receita_prevista_inicial", "Receita prevista inicial"),
        ("receita_prevista_atualizada", "Receita prevista atualizada"),
        ("receita_realizada", "Receita realizada"),
        ("receitas_correntes_realizadas", "Receitas correntes realizadas"),
        ("receitas_capital_realizadas", "Receitas de capital realizadas"),
        ("dotacao_inicial", "Dotação inicial"),
        ("dotacao_atualizada", "Dotação atualizada"),
        ("despesa_empenhada", "Despesa empenhada"),
        ("despesa_liquidada", "Despesa liquidada"),
        ("despesa_paga", "Despesa paga"),
        ("despesas_correntes_empenhadas", "Despesas correntes empenhadas"),
        ("despesas_capital_empenhadas", "Despesas de capital empenhadas"),
        ("saldo_exercicios_anteriores", "Saldo de exercícios anteriores (superávit utilizado)"),
        ("resultado_orcamentario_informado", "Resultado orçamentário informado (déficit negativo)"),
    ]),
    "financeiro": ("Balanço Financeiro", [
        ("receita_orcamentaria", "Receita orçamentária"),
        ("transferencias_recebidas", "Transferências financeiras recebidas"),
        ("recebimentos_extraorcamentarios", "Recebimentos extraorçamentários"),
        ("inscricao_rp_processados", "Inscrição de restos a pagar processados"),
        ("inscricao_rp_nao_processados", "Inscrição de restos a pagar não processados"),
        ("saldo_exercicio_anterior", "Saldo do exercício anterior"),
        ("total_ingressos", "Total dos ingressos"),
        ("despesa_orcamentaria", "Despesa orçamentária"),
        ("transferencias_concedidas", "Transferências financeiras concedidas"),
        ("pagamentos_extraorcamentarios", "Pagamentos extraorçamentários"),
        ("pagamento_rp_processados", "Pagamento de restos a pagar processados"),
        ("pagamento_rp_nao_processados", "Pagamento de restos a pagar não processados"),
        ("saldo_exercicio_seguinte", "Saldo para o exercício seguinte"),
        ("total_dispendios", "Total dos dispêndios"),
    ]),
    "patrimonial": ("Balanço Patrimonial", [
        ("ativo_circulante", "Ativo circulante"),
        ("caixa_equivalentes", "Caixa e equivalentes de caixa"),
        ("creditos_curto_prazo", "Créditos a curto prazo"),
        ("estoques", "Estoques"),
        ("ativo_nao_circulante", "Ativo não circulante"),
        ("realizavel_longo_prazo", "Ativo realizável a longo prazo"),
        ("investimentos", "Investimentos"),
        ("imobilizado", "Imobilizado"),
        ("intangivel", "Intangível"),
        ("ativo_total", "Total do ativo"),
        ("passivo_circulante", "Passivo circulante"),
        ("passivo_nao_circulante", "Passivo não circulante"),
        ("provisoes_longo_prazo", "Provisões a longo prazo (inclui previdenciárias)"),
        ("patrimonio_liquido", "Patrimônio líquido"),
        ("resultado_exercicio_pl", "Resultado do exercício (no PL)"),
        ("passivo_pl_total", "Total do passivo e patrimônio líquido"),
        ("ativo_financeiro", "Ativo financeiro (Lei 4.320)"),
        ("ativo_permanente", "Ativo permanente (Lei 4.320)"),
        ("passivo_financeiro", "Passivo financeiro (Lei 4.320)"),
        ("passivo_permanente", "Passivo permanente (Lei 4.320)"),
        ("superavit_financeiro_informado", "Superávit/déficit financeiro informado"),
    ]),
    "dvp": ("Demonstração das Variações Patrimoniais", [
        ("vpa_total", "Total das variações patrimoniais aumentativas"),
        ("vpd_total", "Total das variações patrimoniais diminutivas"),
        ("resultado_patrimonial_informado", "Resultado patrimonial informado"),
        ("vpa_tributarias", "VPA de impostos, taxas e contribuições de melhoria"),
        ("vpa_transferencias", "VPA de transferências e delegações recebidas"),
        ("vpd_pessoal", "VPD de pessoal e encargos"),
        ("vpd_previdencia", "VPD de benefícios previdenciários e assistenciais"),
        ("vpd_bens_servicos", "VPD de uso de bens, serviços e consumo de capital fixo"),
        ("vpd_depreciacao", "Depreciação, amortização e exaustão"),
        ("vpd_transferencias", "VPD de transferências e delegações concedidas"),
    ]),
    "dfc": ("Demonstração dos Fluxos de Caixa", [
        ("fluxo_operacional", "Fluxo de caixa líquido das atividades operacionais"),
        ("fluxo_investimento", "Fluxo de caixa líquido das atividades de investimento"),
        ("fluxo_financiamento", "Fluxo de caixa líquido das atividades de financiamento"),
        ("geracao_liquida_caixa", "Geração líquida de caixa e equivalentes"),
        ("caixa_inicial", "Caixa e equivalentes inicial"),
        ("caixa_final", "Caixa e equivalentes final"),
    ]),
    "anterior": ("Exercício anterior (colunas comparativas)", [
        ("ativo_total", "Total do ativo"),
        ("ativo_circulante", "Ativo circulante"),
        ("caixa_equivalentes", "Caixa e equivalentes de caixa"),
        ("passivo_circulante", "Passivo circulante"),
        ("passivo_nao_circulante", "Passivo não circulante"),
        ("patrimonio_liquido", "Patrimônio líquido"),
        ("vpa_total", "Total das VPA"),
        ("vpd_total", "Total das VPD"),
        ("receita_realizada", "Receita realizada"),
        ("despesa_empenhada", "Despesa empenhada"),
    ]),
}
MAX_VALUE = 1e15


def clean_values(raw) -> dict:
    """Mantém só os campos conhecidos, com número finito ou None."""
    raw = raw if isinstance(raw, dict) else {}
    result = {}
    for section, (_label, fields) in FIELDS.items():
        source = raw.get(section) if isinstance(raw.get(section), dict) else {}
        values = {}
        for key, _ in fields:
            value = source.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value) \
                    or abs(value) > MAX_VALUE:
                value = None
            values[key] = round(float(value), 2) if value is not None else None
        result[section] = values
    return result


def _all(*values):
    return all(value is not None for value in values)


def _div(a, b):
    return a / b if _all(a, b) and b != 0 else None


def _sum(*values):
    return sum(values) if _all(*values) else None


def tolerance(*values) -> float:
    """Diferença aceita: R$ 1,00 ou 0,001% do maior valor (arredondamentos de centavos e de milhar)."""
    magnitude = max((abs(v) for v in values if v is not None), default=0)
    return max(1.0, magnitude * 1e-5)


def indicators(values: dict) -> list[dict]:
    bo, bf, bp, dvp, dfc, ant = (values[k] for k in ("orcamentario", "financeiro", "patrimonial", "dvp", "dfc", "anterior"))
    items = []

    def add(key, group, name, value, kind, formula, status="neutro", reading=""):
        if value is None:
            return
        items.append({"key": key, "group": group, "name": name, "value": round(value, 6), "kind": kind,
                      "formula": formula, "status": status, "reading": reading})

    # Orçamentário
    q = _div(bo["receita_realizada"], bo["receita_prevista_atualizada"])
    if q is not None:
        if q < 0.85:
            status, reading = "critico", "Frustração relevante de receita: a arrecadação ficou abaixo de 85% da previsão atualizada."
        elif q < 0.95:
            status, reading = "atencao", "Arrecadação abaixo da previsão. Avalie a limitação de empenho (LRF, art. 9º)."
        elif q > 1.10:
            status, reading = "atencao", "Arrecadação mais de 10% acima do previsto: pode indicar previsão subestimada."
        else:
            status, reading = "bom", "Arrecadação próxima da previsão atualizada."
        add("execucao_receita", "Orçamentário", "Execução da receita", q, "pct",
            "Receita realizada ÷ previsão atualizada", status, reading)
    q = _div(bo["despesa_empenhada"], bo["dotacao_atualizada"])
    add("execucao_despesa", "Orçamentário", "Execução da despesa", q, "pct",
        "Despesa empenhada ÷ dotação atualizada", "neutro",
        "Parcela da autorização orçamentária efetivamente empenhada.")
    if _all(bo["receita_realizada"], bo["despesa_empenhada"]):
        result = bo["receita_realizada"] - bo["despesa_empenhada"]
        cover = bo["saldo_exercicios_anteriores"]
        if result >= 0:
            status, reading = "bom", "Superávit orçamentário: a receita realizada cobriu a despesa empenhada."
        elif cover is not None and cover >= -result - tolerance(result, cover):
            status, reading = "atencao", ("Déficit orçamentário coberto pelo superávit financeiro de exercícios anteriores "
                                          "usado na abertura de créditos adicionais (Lei 4.320, art. 43, § 1º, I).")
        else:
            status, reading = "critico", ("Déficit orçamentário sem cobertura identificada por superávit financeiro de "
                                          "exercícios anteriores. Verifique o equilíbrio (LRF, art. 1º, § 1º).")
        add("resultado_orcamentario", "Orçamentário", "Resultado orçamentário", result, "money",
            "Receita realizada − despesa empenhada", status, reading)
        add("quociente_resultado_orcamentario", "Orçamentário", "Quociente do resultado orçamentário",
            _div(bo["receita_realizada"], bo["despesa_empenhada"]), "ratio",
            "Receita realizada ÷ despesa empenhada", status, "Acima de 1 indica superávit; abaixo de 1, déficit.")
    add("liquidacao", "Orçamentário", "Despesa liquidada sobre empenhada",
        _div(bo["despesa_liquidada"], bo["despesa_empenhada"]), "pct", "Despesa liquidada ÷ despesa empenhada",
        "neutro", "A diferença tende a virar restos a pagar não processados.")
    add("pagamento", "Orçamentário", "Despesa paga sobre liquidada",
        _div(bo["despesa_paga"], bo["despesa_liquidada"]), "pct", "Despesa paga ÷ despesa liquidada",
        "neutro", "A diferença tende a virar restos a pagar processados.")
    if _all(bo["despesa_empenhada"], bo["despesa_paga"]):
        add("rp_estimado", "Orçamentário", "Restos a pagar do exercício (estimado)",
            bo["despesa_empenhada"] - bo["despesa_paga"], "money", "Despesa empenhada − despesa paga", "neutro",
            "Valor que deve aparecer como inscrição de restos a pagar no Balanço Financeiro.")

    # Financeiro
    if _all(bf["saldo_exercicio_seguinte"], bf["saldo_exercicio_anterior"]):
        result = bf["saldo_exercicio_seguinte"] - bf["saldo_exercicio_anterior"]
        add("resultado_financeiro_exercicio", "Financeiro", "Variação do saldo financeiro no exercício", result, "money",
            "Saldo para o exercício seguinte − saldo do exercício anterior",
            "bom" if result >= 0 else "atencao",
            "Aumento das disponibilidades." if result >= 0 else "Redução das disponibilidades no exercício.")

    # Patrimonial
    pc, pnc, ac = bp["passivo_circulante"], bp["passivo_nao_circulante"], bp["ativo_circulante"]
    q = _div(bp["caixa_equivalentes"], pc)
    if q is not None:
        add("liquidez_imediata", "Patrimonial", "Liquidez imediata", q, "ratio",
            "Caixa e equivalentes ÷ passivo circulante", "bom" if q >= 1 else "atencao",
            "Disponibilidades cobrem as obrigações de curto prazo." if q >= 1
            else "Disponibilidades insuficientes para todas as obrigações de curto prazo.")
    q = _div(ac, pc)
    if q is not None:
        add("liquidez_corrente", "Patrimonial", "Liquidez corrente", q, "ratio",
            "Ativo circulante ÷ passivo circulante",
            "bom" if q >= 1 else "critico" if q < 0.5 else "atencao",
            "Ativo de curto prazo cobre o passivo de curto prazo." if q >= 1
            else "Ativo de curto prazo inferior ao passivo de curto prazo.")
    q = _div(_sum(ac, bp["realizavel_longo_prazo"]), _sum(pc, pnc))
    if q is not None:
        add("liquidez_geral", "Patrimonial", "Liquidez geral", q, "ratio",
            "(Ativo circulante + realizável a longo prazo) ÷ (passivo circulante + não circulante)",
            "bom" if q >= 1 else "atencao",
            "Quando há provisão matemática previdenciária no passivo não circulante, o índice costuma ficar abaixo de 1; "
            "leia junto com a nota do RPPS.")
    debt = _sum(pc, pnc)
    q = _div(debt, bp["ativo_total"])
    if q is not None:
        add("endividamento_geral", "Patrimonial", "Endividamento geral", q, "pct",
            "(Passivo circulante + não circulante) ÷ ativo total",
            "critico" if q > 1 else "atencao" if q > 0.5 else "bom",
            "Passivo exigível maior que o ativo: patrimônio líquido negativo." if q > 1
            else "Mais da metade do ativo está comprometida com terceiros." if q > 0.5
            else "Ativo financiado majoritariamente por recursos próprios.")
    add("composicao_endividamento", "Patrimonial", "Composição do endividamento", _div(pc, debt), "pct",
        "Passivo circulante ÷ (passivo circulante + não circulante)", "neutro",
        "Parcela das obrigações que vence no curto prazo.")
    if _all(bp["ativo_financeiro"], bp["passivo_financeiro"]):
        result = bp["ativo_financeiro"] - bp["passivo_financeiro"]
        add("superavit_financeiro", "Patrimonial", "Superávit financeiro (Lei 4.320, art. 43, § 2º)", result, "money",
            "Ativo financeiro − passivo financeiro", "bom" if result >= 0 else "critico",
            "Fonte para abertura de créditos adicionais no exercício seguinte (respeitadas as fontes de recursos)."
            if result >= 0 else "Déficit financeiro: obrigações financeiras superam as disponibilidades.")
    if _all(bp["ativo_total"], ant["ativo_total"]) and ant["ativo_total"]:
        add("variacao_ativo", "Patrimonial", "Variação do ativo total", bp["ativo_total"] / ant["ativo_total"] - 1, "pct",
            "Ativo total ÷ ativo total do exercício anterior − 1", "neutro", "")
    if _all(bp["patrimonio_liquido"], ant["patrimonio_liquido"]) and ant["patrimonio_liquido"]:
        add("variacao_pl", "Patrimonial", "Variação do patrimônio líquido",
            (bp["patrimonio_liquido"] - ant["patrimonio_liquido"]) / abs(ant["patrimonio_liquido"]),
            "pct", "(PL − PL do exercício anterior) ÷ |PL do exercício anterior|", "neutro", "")

    # Variações patrimoniais
    if _all(dvp["vpa_total"], dvp["vpd_total"]):
        result = dvp["vpa_total"] - dvp["vpd_total"]
        add("resultado_patrimonial", "Variações patrimoniais", "Resultado patrimonial do exercício", result, "money",
            "VPA − VPD", "bom" if result >= 0 else "atencao",
            "Superávit patrimonial." if result >= 0 else "Déficit patrimonial: as VPD superaram as VPA.")
        add("quociente_resultado_patrimonial", "Variações patrimoniais", "Quociente do resultado patrimonial",
            _div(dvp["vpa_total"], dvp["vpd_total"]), "ratio", "VPA ÷ VPD", "neutro", "")
    add("peso_pessoal", "Variações patrimoniais", "Pessoal e encargos sobre VPD", _div(dvp["vpd_pessoal"], dvp["vpd_total"]),
        "pct", "VPD de pessoal e encargos ÷ total das VPD", "neutro",
        "Indicador patrimonial; não substitui o limite de despesa com pessoal da LRF (RGF).")

    # Fluxos de caixa
    add("geracao_caixa", "Fluxos de caixa", "Geração líquida de caixa", dfc["geracao_liquida_caixa"], "money",
        "Soma dos fluxos operacional, de investimento e de financiamento", "neutro", "")
    return items


def checks(values: dict) -> list[dict]:
    bo, bf, bp, dvp, dfc, ant = (values[k] for k in ("orcamentario", "financeiro", "patrimonial", "dvp", "dfc", "anterior"))
    items = []

    def compare(key, title, statements, expected, found, explanation, *, warn=False, labels=("Esperado", "Informado")):
        if not _all(expected, found):
            items.append({"key": key, "title": title, "statements": statements, "status": "nao_verificado",
                          "expected": expected, "found": found, "difference": None, "labels": labels,
                          "explanation": "Valores insuficientes para conferir. Corrija em Valores extraídos se o "
                                         "demonstrativo trouxer a informação."})
            return
        difference = round(found - expected, 2)
        ok = abs(difference) <= tolerance(expected, found)
        items.append({"key": key, "title": title, "statements": statements,
                      "status": "ok" if ok else ("atencao" if warn else "divergente"),
                      "expected": expected, "found": found, "difference": difference, "labels": labels,
                      "explanation": "Confere." if ok else explanation})

    pl_total = bp["passivo_pl_total"]
    if pl_total is None:
        pl_total = _sum(bp["passivo_circulante"], bp["passivo_nao_circulante"], bp["patrimonio_liquido"])
    compare("bp_equacao", "Ativo = Passivo + Patrimônio líquido", ["BP"], bp["ativo_total"], pl_total,
            "O Balanço Patrimonial não fecha. Confira totais, somatórios dos grupos e o PL.",
            labels=("Ativo total", "Passivo + PL"))
    compare("bp_ativo_grupos", "Circulante + não circulante = ativo total", ["BP"],
            _sum(bp["ativo_circulante"], bp["ativo_nao_circulante"]), bp["ativo_total"],
            "A soma dos grupos do ativo difere do total apresentado.", labels=("Soma dos grupos", "Ativo total"))
    compare("bp_passivo_grupos", "Passivos + PL = total do passivo", ["BP"],
            _sum(bp["passivo_circulante"], bp["passivo_nao_circulante"], bp["patrimonio_liquido"]), bp["passivo_pl_total"],
            "A soma dos grupos do passivo e do PL difere do total apresentado.", labels=("Soma dos grupos", "Total informado"))
    compare("bp_financeiro_permanente", "Ativo financeiro + permanente = ativo total", ["BP (quadro da Lei 4.320)"],
            bp["ativo_total"], _sum(bp["ativo_financeiro"], bp["ativo_permanente"]),
            "O quadro dos ativos financeiros e permanentes não reconcilia com o ativo total do BP.",
            labels=("Ativo total", "Financeiro + permanente"))
    if _all(bp["ativo_financeiro"], bp["passivo_financeiro"]):
        compare("bp_superavit_financeiro", "Superávit financeiro calculado = informado", ["BP (quadro da Lei 4.320)"],
                bp["ativo_financeiro"] - bp["passivo_financeiro"], bp["superavit_financeiro_informado"],
                "O superávit/déficit financeiro informado difere de ativo financeiro − passivo financeiro.",
                labels=("Calculado", "Informado"))
    compare("dvp_resultado", "VPA − VPD = resultado patrimonial", ["DVP"],
            _sum(dvp["vpa_total"], -dvp["vpd_total"] if dvp["vpd_total"] is not None else None),
            dvp["resultado_patrimonial_informado"],
            "O resultado patrimonial informado difere da diferença entre VPA e VPD.", labels=("Calculado", "Informado"))
    dvp_result = dvp["resultado_patrimonial_informado"]
    if dvp_result is None and _all(dvp["vpa_total"], dvp["vpd_total"]):
        dvp_result = dvp["vpa_total"] - dvp["vpd_total"]
    compare("dvp_bp_resultado", "Resultado da DVP = resultado do exercício no PL", ["DVP", "BP"],
            dvp_result, bp["resultado_exercicio_pl"],
            "O resultado do exercício no patrimônio líquido deve ser igual ao resultado patrimonial da DVP.",
            labels=("DVP", "BP"))
    if _all(bp["patrimonio_liquido"], ant["patrimonio_liquido"]):
        compare("pl_variacao", "Variação do PL explicada pelo resultado", ["BP", "DVP"],
                dvp_result, bp["patrimonio_liquido"] - ant["patrimonio_liquido"],
                "A variação do PL difere do resultado patrimonial. É comum haver ajustes de exercícios anteriores ou "
                "outras mutações: explique em nota (DMPL).", warn=True, labels=("Resultado da DVP", "Variação do PL"))
    compare("bf_equilibrio", "Total dos ingressos = total dos dispêndios", ["BF"],
            bf["total_ingressos"], bf["total_dispendios"], "O Balanço Financeiro não fecha.",
            labels=("Ingressos", "Dispêndios"))
    compare("bf_ingressos", "Soma dos ingressos = total", ["BF"],
            _sum(bf["receita_orcamentaria"], bf["transferencias_recebidas"], bf["recebimentos_extraorcamentarios"],
                 bf["saldo_exercicio_anterior"]), bf["total_ingressos"],
            "A soma das linhas de ingresso difere do total apresentado.", labels=("Soma das linhas", "Total"))
    compare("bf_dispendios", "Soma dos dispêndios = total", ["BF"],
            _sum(bf["despesa_orcamentaria"], bf["transferencias_concedidas"], bf["pagamentos_extraorcamentarios"],
                 bf["saldo_exercicio_seguinte"]), bf["total_dispendios"],
            "A soma das linhas de dispêndio difere do total apresentado.", labels=("Soma das linhas", "Total"))
    compare("bf_bo_receita", "Receita orçamentária: BF = BO", ["BF", "BO"],
            bo["receita_realizada"], bf["receita_orcamentaria"],
            "A receita orçamentária do BF difere da receita realizada no BO. Verifique deduções (ex.: FUNDEB) "
            "apresentadas de forma diferente nos dois quadros.", labels=("BO", "BF"))
    compare("bf_bo_despesa", "Despesa orçamentária: BF = BO", ["BF", "BO"],
            bo["despesa_empenhada"], bf["despesa_orcamentaria"],
            "A despesa orçamentária do BF difere da despesa empenhada no BO.", labels=("BO", "BF"))
    compare("bo_resultado", "Resultado orçamentário informado", ["BO"],
            _sum(bo["receita_realizada"], -bo["despesa_empenhada"] if bo["despesa_empenhada"] is not None else None),
            bo["resultado_orcamentario_informado"],
            "O déficit/superávit informado no BO difere de receita realizada − despesa empenhada.",
            labels=("Calculado", "Informado"))
    compare("bo_bf_restos_a_pagar", "Restos a pagar inscritos = empenhado − pago", ["BO", "BF"],
            _sum(bo["despesa_empenhada"], -bo["despesa_paga"] if bo["despesa_paga"] is not None else None),
            _sum(bf["inscricao_rp_processados"], bf["inscricao_rp_nao_processados"]),
            "A inscrição de restos a pagar no BF difere da despesa empenhada e não paga no BO. Verifique "
            "cancelamentos e a inscrição de RP processados e não processados.", labels=("BO", "BF"))
    compare("bf_bp_caixa", "Saldo para o exercício seguinte = caixa e equivalentes", ["BF", "BP"],
            bp["caixa_equivalentes"], bf["saldo_exercicio_seguinte"],
            "O saldo do BF difere do caixa e equivalentes do BP. Pode haver aplicações classificadas como "
            "investimento ou depósitos de terceiros; explique em nota se for o caso.", warn=True, labels=("BP", "BF"))
    compare("bf_saldo_anterior", "Saldo do exercício anterior = caixa do BP anterior", ["BF", "BP"],
            ant["caixa_equivalentes"], bf["saldo_exercicio_anterior"],
            "O saldo inicial do BF difere do caixa do exercício anterior no BP comparativo.", warn=True,
            labels=("BP anterior", "BF"))
    if _all(dfc["caixa_inicial"], dfc["geracao_liquida_caixa"]):
        compare("dfc_fechamento", "Caixa inicial + geração líquida = caixa final", ["DFC"],
                dfc["caixa_inicial"] + dfc["geracao_liquida_caixa"], dfc["caixa_final"],
                "A DFC não fecha: caixa inicial somado à geração líquida difere do caixa final.",
                labels=("Calculado", "Caixa final"))
    if dfc["caixa_final"] is not None:
        compare("dfc_bp_caixa", "Caixa final da DFC = caixa e equivalentes do BP", ["DFC", "BP"],
                bp["caixa_equivalentes"], dfc["caixa_final"],
                "O caixa final da DFC difere do caixa e equivalentes do BP.", labels=("BP", "DFC"))
    return items


def evaluate(raw_values) -> tuple[dict, list[dict], list[dict]]:
    values = clean_values(raw_values)
    return values, indicators(values), checks(values)
