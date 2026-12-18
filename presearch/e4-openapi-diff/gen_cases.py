#!/usr/bin/env python3
"""E4: generate 20 OpenAPI diff test cases (base spec + mutations)."""
import json, copy, os

BASE = {
    "openapi": "3.0.3",
    "info": {"title": "Refund API", "version": "1.0.0", "description": "订单退款接口"},
    "paths": {
        "/refund": {
            "post": {
                "summary": "创建退款",
                "operationId": "createRefund",
                "parameters": [
                    {"name": "X-Request-Id", "in": "header", "required": False, "schema": {"type": "string"}}
                ],
                "requestBody": {
                    "required": True,
                    "content": {"application/json": {"schema": {"$ref": "#/components/schemas/CreateRefundRequest"}}},
                },
                "responses": {
                    "200": {"description": "成功", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Refund"}}}},
                    "400": {"description": "参数错误", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}},
                },
            }
        },
        "/refund/{id}": {
            "get": {
                "summary": "查询退款",
                "operationId": "getRefund",
                "parameters": [{"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}],
                "responses": {"200": {"description": "成功", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Refund"}}}}},
            }
        },
    },
    "components": {
        "schemas": {
            "CreateRefundRequest": {
                "type": "object",
                "required": ["orderId", "amount"],
                "properties": {
                    "orderId": {"type": "string"},
                    "amount": {"type": "number"},
                    "reason": {"type": "string"},
                    "channel": {"type": "string", "enum": ["wechat", "alipay"]},
                },
            },
            "Refund": {
                "type": "object",
                "required": ["id", "refundStatus"],
                "properties": {
                    "id": {"type": "string"},
                    "refundStatus": {"type": "string", "enum": ["pending", "success", "failed"]},
                    "amount": {"type": "number"},
                    "detail": {"$ref": "#/components/schemas/RefundDetail"},
                },
            },
            "RefundDetail": {
                "allOf": [
                    {"type": "object", "properties": {"operator": {"type": "string"}}},
                    {"type": "object", "properties": {"timestamp": {"type": "integer"}}},
                ]
            },
            "Error": {"type": "object", "properties": {"code": {"type": "integer"}, "message": {"type": "string"}}},
        }
    },
}

def case(name, mutator, expect_breaking, note):
    v2 = copy.deepcopy(BASE)
    mutator(v2)
    return {"name": name, "expect_breaking": expect_breaking, "note": note, "v2": v2}

cases = []
# ---- breaking ----
cases.append(case("01-remove-endpoint", lambda v: v["paths"].pop("/refund/{id}"), True, "删除端点"))
cases.append(case("02-remove-response-field", lambda v: v["components"]["schemas"]["Refund"]["properties"].pop("amount"), True, "删除响应字段"))
cases.append(case("03-response-field-type-change", lambda v: v["components"]["schemas"]["Refund"]["properties"]["amount"].update(type="string"), True, "响应字段类型 number→string"))
cases.append(case("04-add-required-request-param", lambda v: v["paths"]["/refund"]["post"]["parameters"].append({"name":"X-Tenant","in":"header","required":True,"schema":{"type":"string"}}), True, "新增必填请求参数"))
cases.append(case("05-optional-to-required", lambda v: v["paths"]["/refund"]["post"]["parameters"][0].update(required=True), True, "请求参数可选转必填"))
cases.append(case("06-request-enum-narrow", lambda v: v["components"]["schemas"]["CreateRefundRequest"]["properties"]["channel"].update(enum=["wechat"]), True, "请求枚举收窄"))
cases.append(case("07-response-enum-expand", lambda v: v["components"]["schemas"]["Refund"]["properties"]["refundStatus"]["enum"].append("closed"), True, "响应枚举扩张（客户端不认识新值）"))
cases.append(case("08-requestbody-add-required-prop", lambda v: (v["components"]["schemas"]["CreateRefundRequest"]["required"].append("reason")), True, "请求体新增必填属性"))
cases.append(case("09-param-type-change", lambda v: v["paths"]["/refund"]["post"]["parameters"][0]["schema"].update(type="integer"), True, "参数类型变更"))
cases.append(case("10-param-in-change", lambda v: v["paths"]["/refund"]["post"]["parameters"][0].update(**{"in":"query"}), True, "参数位置 header→query"))
cases.append(case("11-remove-response-code", lambda v: v["paths"]["/refund"]["post"]["responses"].pop("400"), True, "删除错误响应码（语义收窄）"))
# ---- compatible / non-breaking ----
cases.append(case("12-add-endpoint", lambda v: v["paths"].update({"/refund/batch":{"post":{"summary":"批量退款","responses":{"200":{"description":"ok"}}}}}), False, "新增端点"))
cases.append(case("13-add-optional-param", lambda v: v["paths"]["/refund"]["post"]["parameters"].append({"name":"X-Trace","in":"header","required":False,"schema":{"type":"string"}}), False, "新增可选请求参数"))
cases.append(case("14-add-response-field", lambda v: v["components"]["schemas"]["Refund"]["properties"].update(operatorName={"type":"string"}), False, "新增响应字段"))
cases.append(case("15-request-enum-expand", lambda v: v["components"]["schemas"]["CreateRefundRequest"]["properties"]["channel"]["enum"].append("unionpay"), False, "请求枚举扩张（服务端接受更多）"))
cases.append(case("16-doc-only-change", lambda v: v["paths"]["/refund"]["post"].update(summary="创建退款（新版文案）"), False, "纯文档文案变更"))
cases.append(case("17-requestbody-add-optional-prop", lambda v: v["components"]["schemas"]["CreateRefundRequest"]["properties"].update(notifyUrl={"type":"string"}), False, "请求体新增可选属性"))
# ---- edge cases ----
cases.append(case("18-nested-ref-change", lambda v: v["components"]["schemas"]["RefundDetail"]["allOf"][0]["type" if False else "x-noop"] if False else v["components"]["schemas"]["RefundDetail"]["allOf"][0]["properties"]["operator"].update(type="integer"), True, "$ref/allOf 嵌套内部字段类型变更"))
cases.append(case("19-required-order-noise", lambda v: v["components"]["schemas"]["CreateRefundRequest"].update(required=["amount","orderId"]), False, "required 数组顺序变化（噪声，非变更）"))
cases.append(case("20-field-rename", lambda v: (v["components"]["schemas"]["Refund"]["properties"].pop("amount"), v["components"]["schemas"]["Refund"]["properties"].update(totalAmount={"type":"number"})), True, "字段重命名=删除+新增（应以 breaking 检出）"))

os.makedirs("cases", exist_ok=True)
with open("cases/base.json", "w") as f:
    json.dump(BASE, f, ensure_ascii=False, indent=2)
manifest = []
for c in cases:
    path = f"cases/{c['name']}.json"
    with open(path, "w") as f:
        json.dump(c["v2"], f, ensure_ascii=False, indent=2)
    manifest.append({"name": c["name"], "expect_breaking": c["expect_breaking"], "note": c["note"]})
with open("cases/manifest.json", "w") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
print(f"generated {len(cases)} cases")
for m in manifest:
    print(f"  {'BREAK' if m['expect_breaking'] else 'ok  '} {m['name']}: {m['note']}")
