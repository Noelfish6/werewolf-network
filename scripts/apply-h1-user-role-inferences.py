"""Apply the user's H1 postgame inferences, preserving public observations."""
from pathlib import Path
import csv,json

OUT=Path(__file__).resolve().parents[2]/'outputs/H1_SNA'
evidence=json.loads((OUT/'evidence/user_role_inferences.json').read_text())
tables=json.loads((OUT/'tables.json').read_text())
for record in evidence['players']:
    player=next(p for p in tables['players'] if p['player_id']==record['player_id'])
    old_note=player['notes']
    nickname_note=old_note[old_note.index('昵称经原视频'):] if '昵称经原视频' in old_note else ''
    player.update(true_role=record['true_role'],role_status='user_inferred',true_camp=record['true_camp'],camp_status='user_inferred',
        role_evidence='|'.join(record['context_utterance_ids']),
        notes=f"2026-12-04用户推定：{record['role_zh']}。{record['reason']}依据见evidence/user_role_inferences.json；非旁白确认。"+nickname_note)
issue=next(r for r in tables['review_issues'] if r['issue_id']=='H1-Q12')
issue.update(description='旁白确认1、5、8、11身份；2、7、9、12由用户赛后推定，其余沿用原有推定或未知。',
    handling='confirmed旁白确认、inferred语境推定、user_inferred用户推定、unknown未知分别记录；赛后身份不改变公开立场。',
    reviewer='用户（2、7、9、12号）',resolution='2026-12-04：2号狼人，7、9、12号平民，四人角色与阵营均标user_inferred。尚无新增翻牌或旁白确认，保留open。')
definitions={
    'role_status':'角色证据等级：confirmed旁白确认，inferred自述或上下文推定，user_inferred用户推定，unknown未知。',
    'camp_status':'阵营证据等级：confirmed确认、inferred语境推定、user_inferred用户推定、unknown未知；与角色等级分别记录。',
    'role_evidence':'判断赛后身份时参考的语境发言ID；用户推定来源见notes及evidence/user_role_inferences.json，不代表当时其他玩家已知道。',
}
for row in tables['data_dictionary']:
    if row['table']=='players' and row['field'] in definitions:row['description_zh']=definitions[row['field']]
for key in ['players','review_issues','data_dictionary']:
    rows=tables[key]
    with (OUT/'csv'/f'{key}.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
(OUT/'tables.json').write_text(json.dumps(tables,ensure_ascii=False),encoding='utf-8')
manifest=json.loads((OUT/'manifest.json').read_text())
manifest['user_role_inferences']={'date':evidence['date'],'status':'user_inferred','source':'evidence/user_role_inferences.json',
    'players':[{'player_id':p['player_id'],'true_role':p['true_role'],'true_camp':p['true_camp']} for p in evidence['players']]}
(OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
print('H1: four user-inferred roles and camps applied; public observations retained.')
