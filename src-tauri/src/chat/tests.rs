use super::*;
fn draft(url: &str) -> Draft {
    Draft {
        name: "Home".into(),
        base: url.into(),
        model: "team/m-1.2:fast".into(),
        quality: "".into(),
    }
}
fn target(s: &Store) -> Target {
    let p = &s.profiles[0];
    Target {
        id: p.id.clone(),
        revision: p.stamp(p.key().read().unwrap().as_ref()),
    }
}
#[test]
fn config_and_replies() {
    for bad in [
        "http://example.org",
        "https://u:p@host",
        "https://host/?x",
        "file:///c:/",
        "https://host#frag",
        "https://host/../x",
        "https://host/%2e",
        "https://host/v1/chat/completions",
        "http://localhost.example/v1",
        "https://host/models",
    ] {
        assert!(base_url(bad).is_err())
    }
    assert_eq!(
        base_url("https://EXAMPLE.com:443/p/v1/").unwrap(),
        "https://example.com/p/v1"
    );
    let mut d = draft("https://example.org/v1");
    assert_eq!(d.model(true), "team/m-1.2:fast");
    d.quality = "a/b.c:q".into();
    assert_eq!(d.model(true), "a/b.c:q");
    assert_eq!(
        answer(&json!({"choices":[{"finish_reason":"length","message":{"content":"cut"}}]})),
        Err("chatShort")
    );
    assert_eq!(
        answer(&json!({"choices":[{"message":{"refusal":"x"}}]})),
        Err("chatRefused")
    );
    assert_eq!(
        answer(&json!({"choices":[{"message":{"content":" "}}]})),
        Err(INVALID)
    );
    assert_eq!(status(404, true), "chatNoList");
    assert_eq!(status(404, false), "chatMissing");
    assert_eq!(status(429, false), "chatRate");
    assert_eq!(status(307, false), "chatRedirect");
    assert_eq!(status(504, false), "chatGateway");
    assert_eq!(status(401, false), "chatDenied");
}
#[test]
fn accepts_only_complete_text_responses() {
    let reply = |content: Value| json!({"choices":[{"finish_reason":"stop","message":{"content":content}}]});
    let text = |s: &str| json!({"type":"text","text":s});
    assert_eq!(answer(&reply(json!("Xin chào"))).unwrap(), "Xin chào");
    assert_eq!(
        answer(&reply(json!([
            text("Xin "),
            text("chào"),
            text("\n"),
            text("世界!")
        ])))
        .unwrap(),
        "Xin chào\n世界!"
    );
    for content in [
        json!([]),
        json!([text(" ")]),
        json!([text("a"), text("\0")]),
        json!([text("ok"),{"type":"image_url"}]),
        json!([text("ok"),{"type":"text","text":2}]),
        json!([{"type":"reasoning","text":"private"}]),
        json!([text(&"🌍".repeat(50000)), text("!")]),
    ] {
        assert_eq!(answer(&reply(content)), Err(INVALID));
    }
    assert_eq!(
        answer(&reply(
            json!([text("a"),{"type":"refusal","refusal":"blocked"}])
        )),
        Err("chatRefused")
    );
    for (field, value) in [
        ("tool_calls", json!([{}])),
        ("function_call", json!({})),
        ("role", json!("user")),
    ] {
        let mut invalid = reply(json!("partial"));
        invalid["choices"][0]["message"][field] = value;
        assert_eq!(answer(&invalid), Err(INVALID));
    }
    let mut malformed = reply(json!("partial"));
    malformed["choices"][0]["finish_reason"] = json!(true);
    assert_eq!(answer(&malformed), Err(INVALID));
}
#[test]
fn persistence_and_vault_isolation() {
    let path = std::env::temp_dir().join(format!("qt-{}.json", uuid()));
    let mut s = Store::load(&path).unwrap();
    let mut d = draft("https://example.org/v1");
    let id = s.save(None, d.clone()).unwrap();
    let stale = target(&s);
    let old = s.profiles[0].key();
    old.test_write().unwrap();
    assert!(s.find(&stale).is_err());
    d.name = "Office".into();
    s.save(None, d.clone()).unwrap();
    s.commit(&path).unwrap();
    let mut s = Store::load(&path).unwrap();
    assert_eq!(s.profiles[0].id, id);
    assert_eq!(s.list().unwrap()[0]["configured"], true);
    assert_eq!(s.list().unwrap()[1]["configured"], false);
    assert!(!fs::read_to_string(&path).unwrap().contains(&"q".repeat(32)));
    let stale = target(&s);
    d.name = "Home".into();
    d.base = "https://example.org/v2".into();
    s.save(Some(target(&s)), d).unwrap();
    assert!(old.read().unwrap().is_none());
    assert!(s.profiles[0].key().read().unwrap().is_none());
    assert!(s.delete(&stale).is_err());
    s.delete(&target(&s)).unwrap();
    s.commit(&path).unwrap();
    assert_eq!(Store::load(&path).unwrap().profiles.len(), 1);
    fs::remove_file(path).unwrap();
}
#[test]
fn cancel_before_and_during() {
    let t = Tasks::default();
    tauri::async_runtime::block_on(async {
        t.cancel("early".into()).unwrap();
        assert_eq!(
            t.run("early".into(), async { Ok(Value::Null) }).await,
            Err(CANCEL)
        );
        assert_eq!(
            t.run("running".into(), async {
                t.cancel("running".into())?;
                Ok(Value::Null)
            })
            .await,
            Err(CANCEL)
        );
        assert!(t
            .run("next".into(), async { Ok(Value::Null) })
            .await
            .is_ok())
    })
}
#[test]
fn transport_slot_is_scoped_to_verified_profile_key_revision_and_destination() {
    let clients = Connections::default();
    let mut target = Target {
        id: uuid(),
        revision: format!("{}-1", uuid()),
    };
    let base = "https://example.org/v1";
    let builds = std::cell::Cell::new(0);
    let acquire = |target: &Target, base: &str| {
        clients
            .get(target, base, || {
                builds.set(builds.get() + 1);
                Client::builder()
            })
            .unwrap()
    };
    let _first = acquire(&target, base);
    let _second = acquire(&target, base);
    assert_eq!(builds.get(), 1);
    target.id = uuid();
    let _third = acquire(&target, base);
    target.revision = target.revision.replace("-1", "-2");
    let _fourth = acquire(&target, base);
    target.revision = format!("{}-2", uuid());
    let _fifth = acquire(&target, base);
    let _sixth = acquire(&target, "https://example.org/v2");
    assert_eq!(builds.get(), 5);
    clients.clear().unwrap();
    let _seventh = acquire(&target, "https://example.org/v2");
    assert_eq!(builds.get(), 6);
}

#[test]
fn chat_timings_distinguish_unsent_waiting_and_received() {
    let start = Instant::now();
    let mut report = Report::default();
    let unsent = report.receipt(start);
    assert_eq!(unsent["attempted"], false);
    assert!(unsent["prepareMs"].is_null());
    report.sent = Some(Instant::now());
    let waiting = report.receipt(start);
    assert!(waiting["prepareMs"].is_number() && waiting["headersMs"].is_null());
    report.headers(200, &reqwest::header::HeaderMap::new());
    let final_report = report.receipt(start);
    assert!(
        final_report["prepareMs"].as_u64().unwrap() + final_report["headersMs"].as_u64().unwrap()
            <= final_report["ms"].as_u64().unwrap()
    );
}

#[test]
#[ignore = "Run via scripts/chat-fixture.cjs using two local listeners"]
fn loopback_servers() {
    let port = |name| std::env::var(name).unwrap().parse::<u16>().unwrap();
    let a = draft(&format!("https://127.0.0.1:{}/custom/v1", port("QT_TLS")));
    let b = draft(&format!("http://127.0.0.1:{}/local/v1", port("QT_HTTP")));
    let ca = reqwest::Certificate::from_pem(&fs::read(std::env::var("QT_CA").unwrap()).unwrap())
        .unwrap();
    let client = || Client::builder().add_root_certificate(ca.clone());
    let k = crate::credentials::synthetic_entry();
    tauri::async_runtime::block_on(async {
        // Same TLS listener, CA, model and request. Alternate a new client and the
        // application transport. One warmup pair, then twenty measured pairs.
        let config = draft(&format!("https://127.0.0.1:{}/measure/v1", port("QT_TLS")));
        let target = Target {
            id: uuid(),
            revision: format!("{}-1", uuid()),
        };
        let connections = Connections::default();
        let mut micros = [Vec::new(), Vec::new()];
        for round in 0..=20 {
            for mode in [round % 2, 1 - round % 2] {
                let started = Instant::now();
                let request_client = if mode == 0 {
                    build_client(client()).unwrap()
                } else {
                    connections.get(&target, &config.base, client).unwrap()
                };
                let mut report = Report::default();
                let response = exchange(
                    &request_client,
                    &config,
                    Some(&k),
                    Some(body(config.model(false), "Hello!")),
                    &mut report,
                )
                .await
                .unwrap();
                if round > 0 {
                    micros[mode].push(started.elapsed().as_micros());
                }
                assert_eq!(response, "Success");
                assert_eq!(report.status, Some(200));
                assert!(report.headers_ms.is_some());
            }
        }
        println!(
            "chat_latency_us={}",
            json!({"newClient":micros[0],"pooled":micros[1]})
        );
        connections.clear().unwrap();
        let after_clear = connections.get(&target, &config.base, client).unwrap();
        assert_eq!(
            exchange(
                &after_clear,
                &config,
                Some(&k),
                Some(body(config.model(false), "Hello!")),
                &mut Report::default()
            )
            .await
            .unwrap(),
            "Success"
        );
        assert_eq!(
            send_with(client(), &a, Some(&k), Some(body(a.model(false), "Hello!")))
                .await
                .unwrap(),
            "Success"
        );
        assert_eq!(send_with(client(), &a, Some(&k), None).await, Err(INVALID));
        assert_eq!(
            send_with(client(), &a, Some(&k), Some(body(a.model(false), "Hello!"))).await,
            Err(INVALID)
        );
        assert_eq!(send(&b, Some(&k), None).await, Err("chatUrl"));
        assert_eq!(send(&b, None, None).await, Err("chatNoList"));
        assert_eq!(
            send(&b, None, Some(body(b.model(false), "Hello!")))
                .await
                .unwrap(),
            "Xin chào"
        );
        assert_eq!(
            send(&b, None, None).await.unwrap(),
            json!(["team/m-1.2:fast"])
        );
        let tasks = Tasks::default();
        let mut report = Report::default();
        assert_eq!(
            exchange(
                &build_client(Client::builder()).unwrap(),
                &b,
                None,
                None,
                &mut report
            )
            .await,
            Err("chatRate")
        );
        assert!(report.sent.is_some());
        assert!(report.headers_ms.is_some());
        assert_eq!((report.status, report.retry), (Some(429), Some(17)));
        let pending = tasks.run("a".into(), send(&b, None, None));
        let abort = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            tasks.cancel("a".into()).unwrap()
        };
        assert_eq!(
            futures_util::future::join(pending, abort).await.0,
            Err(CANCEL)
        );
    })
}

#[test]
fn ipc_shapes_allow_discovery_before_selection() {
    let mut d = draft("https://example.org/v1");
    d.model.clear();
    assert!(d.checked().is_ok());
    let mut v = json!({"action":"translate","target":{"id":uuid(),"revision":uuid()},"id":uuid(),
 "payload":{"inputType":"text","sourceLanguage":"auto","targetLanguage":"vi","mode":"quality","sourceContent":"Example","style":{"name":"Natural","instructions":"Translate","preserveFormatting":true},"glossary":[{"source":"A","target":"B"}]}});
    assert!(bounded(&v, 0, &mut 220000));
    let Action::Translate { payload, .. } = serde_json::from_value(v.clone()).unwrap() else {
        panic!()
    };
    let (quality, prompt) = payload.chat_prompt().unwrap();
    assert!(quality && prompt.contains("Example"));
    v["base"] = json!("https://other.example");
    assert!(serde_json::from_value::<Action>(v).is_err());
}

#[test]
fn quick_has_separate_cancellation_and_no_profile_writes() {
    let windows = super::WindowTasks::default();
    let list = super::Action::List;
    assert!(windows.for_action("screen-result", &list).is_err());
    let quick = windows.for_action("quick", &list).unwrap();
    assert!(!std::ptr::eq(
        quick,
        windows.for_action("main", &list).unwrap()
    ));
    for op in ["save", "delete", "key", "clear", "models", "sample"] {
        let target = serde_json::json!({"id":"a".repeat(32),"revision":"b".repeat(32)+"-0"});
        let mut v = serde_json::json!({"action":op,"target":target});
        match op {
            "save" => {
                v["config"] = serde_json::json!({"name":"A","base":"https://example.org","model":"m","quality":""})
            }
            "key" => v["vi"] = serde_json::json!(true),
            "models" | "sample" => v["id"] = serde_json::json!("c".repeat(32)),
            _ => {}
        }
        if op == "sample" {
            v["quality"] = serde_json::json!(false);
        }
        let action = serde_json::from_value(v).unwrap();
        assert!(windows.for_action("quick", &action).is_err());
    }
}

#[test]
fn only_bounded_retry_seconds_from_throttled_responses_are_shown() {
    let mut r = Report::default();
    for (status, raw, expected) in [
        (429, "20", Some(20)),
        (503, "86400", Some(86400)),
        (200, "20", None),
        (429, "86401", None),
        (429, "0", None),
        (503, "+5", None),
        (429, "later", None),
    ] {
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("retry-after", raw.parse().unwrap());
        r.headers(status, &h);
        assert_eq!(r.status, Some(status));
        assert_eq!(r.retry, expected);
        h.append("retry-after", "3".parse().unwrap());
        r.headers(status, &h);
        assert_eq!(r.retry, None);
    }
}
