import asyncio
import hashlib
from types import SimpleNamespace
from src.server.ai.embedding_chunks import embedding_chunks
from src.server.routes import ai_product_documents as route


def test_long_docx_text_is_bounded_and_preserves_source_words():
 text = "First paragraph\\n\\n" + "No adverse reactions were reported. " * 3000
 chunks = embedding_chunks(text)
 assert len(chunks)>1
 assert all(0<len(x["content"].encode())<=6000 for x in chunks)
 assert sum(x["content"].count("No adverse reactions were reported.") for x in chunks)==3000
 assert "First paragraph" in chunks[0]["content"]


def test_utf8_characters_are_not_damaged_or_oversized():
 chunks=embedding_chunks("".join(chr(value) for value in [0x60a3,0x8005,0x672a,0x62a5,0x544a,0x4e0d,0x826f,0x53cd,0x5e94,0x3002])*3000)
 assert len(chunks)>1
 assert all(len(x["content"].encode())<=6000 and chr(0xfffd) not in x["content"] for x in chunks)


def test_long_pdf_pages_keep_page_citations_on_continuation_chunks():
 chunks=embedding_chunks("--- page 2 ---\n"+"clinical sentence. "*2000)
 assert len(chunks)>1
 assert all("--- page 2 ---" in x["content"] for x in chunks)


def test_embeddings_are_batched_and_index_order_is_preserved(monkeypatch):
 calls=[]
 async def create(**kwargs):
  batch=kwargs["input"];calls.append(len(batch))
  return SimpleNamespace(data=[SimpleNamespace(index=i,embedding=[float(i)]*1536) for i in reversed(range(len(batch)))])
 monkeypatch.setattr(route,"is_ai_configured",lambda:True)
 monkeypatch.setenv("OPENAI_API_KEY","test-not-a-real-key")
 monkeypatch.setattr(route,"AsyncOpenAI",lambda **kwargs:SimpleNamespace(embeddings=SimpleNamespace(create=create)))
 vectors=asyncio.run(route._embed_chunks([{"content":"source"} for _ in range(34)]))
 assert calls==[32,2];assert len(vectors)==34;assert vectors[0][0]==0 and vectors[31][0]==31


def test_resume_uses_saved_extraction_without_redownload_or_ai(monkeypatch):
 job={"id":"j","organization_id":"org","product_id":"p","document_id":"d","document_version_id":"v"}
 cached={"id":"e","extracted_text":"Saved original source","extraction_status":"COMPLETED","extracted_fields":{},"source_context":{}}
 class Response:
  def __init__(self,data):self.data=data
  def json(self):return self.data
 async def rest(method,path,**kwargs):
  assert method=="GET"
  return Response([cached] if path.endswith("extractions") else [])
 async def version(_):return {"organization_id":"org","document_id":"d"}
 async def document(_):return {"organization_id":"org","id":"d","product_id":"p","category":"PREVIOUS_PSUR"}
 async def forbidden(*args,**kwargs):raise AssertionError("Completed extraction must not be regenerated")
 async def no_op(*args,**kwargs):pass
 captured=[]
 async def index(job,text):captured.append(text)
 async def set_job(job,payload):captured.append(payload["status"])
 monkeypatch.setattr(route,"_get_document_version",version);monkeypatch.setattr(route,"_get_document",document)
 monkeypatch.setattr(route,"_rest",rest);monkeypatch.setattr(route,"_download_storage_object",forbidden);monkeypatch.setattr(route,"_structured_extract",forbidden)
 monkeypatch.setattr(route,"_persist_field_evidence",no_op);monkeypatch.setattr(route,"_publish_field_proposals",no_op)
 monkeypatch.setattr(route,"_index_saved_text",index);monkeypatch.setattr(route,"_set_job",set_job)
 result=asyncio.run(route._process_document_job(job));assert result["status"]=="COMPLETED";assert captured==["Saved original source","COMPLETED"]


def test_index_resume_embeds_only_missing_chunks(monkeypatch):
 text="A source paragraph. "*300+"\n\n"+"Another source paragraph. "*300
 chunks=embedding_chunks(text)
 existing={"id":"preserved","chunk_sequence":0,"content_hash":hashlib.sha256(chunks[0]["content"].encode()).hexdigest(),"embedding":[1.0]*1536}
 class Response:
  def json(self):return [existing]
 writes=[];embedded=[]
 async def rest(method,path,**kwargs):
  if method=="POST":writes.append(kwargs["json_body"])
  return Response()
 async def embed(chunks):embedded.extend(chunks);return [[2.0]*1536 for _ in chunks]
 monkeypatch.setattr(route,"_rest",rest);monkeypatch.setattr(route,"_embed_chunks",embed)
 job={"organization_id":"org","product_id":"p","document_id":"d","document_version_id":"v"}
 assert asyncio.run(route._index_saved_text(job,text))==len(chunks)
 assert len(embedded)==len(chunks)-1;assert len(writes)==len(chunks)-1
 assert all(row["id"]!="preserved" for row in writes)
