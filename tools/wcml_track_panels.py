"""Reviewed physical boundaries for the two adjoining WCML maps.

A seam cuts the listed TPS edges at the given source ordinate. Adjacent
panels share those very same nodes, including the Helsby roads at Warrington.
An extra portal names a continuing route leaving the displayed corridor.
"""
# name, x/y axis of travel, ordinate, ordered road and edge endpoints
SEAMS = [
    ('LEYLAND', 'y', -4232, 'DS:360156/96032 US:95996/96031 DF:97471/360155 UF:95992/305827'),
    ('EUXT', 'y', -3700, 'DF:97464/352008 UF:96172/97449'),
    ('WIGANNW', 'y', -3100, 'DS:96492/96491 US:96481/97506 DF:96246/96245 UF:96158/97446'),
    ('BMFRLNJ', 'y', -2910, 'DS:96484/97507 US:96472/97503 DF:96237/97460 UF:96149/97443'),
    ('GOLBRNJ', 'y', -2660, 'DF:97432/4618 UF:96140/97567'),
    ('WINWCKJ', 'y', -2300, 'DS:97499/96447 DF:97559/96108 UF:97565/96134 US:96422/96421'),
    ('WRGTNBQ', 'y', -2105, 'DF:96104/97427 UF:370549/289629 DH:307197/307198 UH:307202/97553'),
    ('ACGJN', 'y', -1940, 'DF:96095/97423 UF:96120/97434'),
    ('WEAVERJ', 'y', -1800, 'DF:92693/92222 UF:92270/92719'),
    ('ACBG', 'y', -1655, 'DF:92609/92625 UF:92263/286287'),
    ('HARTFD', 'y', -1490, 'DF:92687/92593 UF:92257/92713'),
    ('WNSFD', 'y', -1240, 'DS:92661/92173 DF:92193/92676 UF:92240/92239 US:92273/91851'),
    ('CREWECY', 'y', -1130, 'DS:91830/91750 DF:91831/91834 UF:91894/91835 US:91895/91840'),
    ('CREWE', 'y', -630, 'DS:92650/292715 US:92144/91555 DF:92644/91557 UF:92154/320705'),
    ('MADELEY', 'y', 250, 'DS:157193/157192 US:157102/130401 DF:355058/157129 UF:51740/157163'),
    ('NTNB', 'y', 550, 'DS:157187/157548 US:355107/130395 DF:51713/353214 UF:130272/336361'),
    ('STAFFRD', 'y', 1120, 'DF:336104/309624 UF:163340/309623'),
    ('PNKRDG', 'y', 1827, 'DF:370122/163260 UF:135070/163335'),
    ('FRASL', 'y', 1950, 'DF:163330/358177 UF:163328/135060'),
    ('BSBYJN', 'y', 2185, 'DF:305707/328217 UF:331920/165142'),
    ('WVRMPTN', 'y', 2380, 'DF:158075/358144 UF:358150/52239'),
    ('COSELEY', 'y', 2453, 'DF:158056/158055 UF:157991/157990'),
    ('TIPTON', 'x', 106660, 'DF:158450/158045 UF:158434/52073'),
    ('DUDLPT', 'x', 106718, 'DF:158447/358120 UF:52068/158433'),
    ('SNDWDUD', 'x', 106772, 'DF:158444/158021 UF:52053/158429'),
    ('GALTILL', 'x', 106850, 'DF:130201/130200 UF:51186/345545'),
    ('SMTHKRS', 'x', 107220, 'DF:361538/362775 UF:52045/158428'),
    ('BHAMNWS', 'x', 108076, 'DF:158467/51964 UF:158419/157927'),
    ('ADERLYP', 'x', 108228, 'DF:158392/164771 UF:157920/164792'),
    ('STECHFD', 'x', 108371, 'DF:158367/157780 UF:157786/157916'),
    ('LEAHALL', 'x', 108455, 'DF:158391/157842 UF:52017/158414'),
    ('MRSTNGR', 'x', 108530, 'DF:158388/158387 UF:52008/52006'),
    ('BHAMINT', 'x', 108640, 'DF:158384/51931 UF:158408/52001'),
]
# Branches and yard entrances identified by the local TPS ways. These are
# exits of the diagram, distinct from actual one-neighbour buffer nodes.
PORTALS = {
    'EUXT': ({}, {'113683': 'Up Chorley'}),
    'BMFRLNJ': ({'353477':'Down goods', '353478':'Up goods'}, {}),
    'GOLBRNJ': ({}, {'306442':'Liverpool line'}),
    'ACGJN': ({}, {'96575':'Up Helsby'}),
    'CREWECY': ({'91843':'Down independent', '292749':'Up independent'}, {}),
    'MADELEY': ({}, {'289436':'Goods line'}),
    'NTNB': ({'355066':'Norton Bridge chord'}, {'369244':'Up fast'}),
    'WIGANNW': ({}, {'288786': 'Down Hindley', '114252': 'Up Hindley'}),
    'WINWCKJ': ({'305899': 'Down Earlestown', '351452': 'Up Earlestown'}, {}),
    'WEAVERJ': ({'94205': 'Down Liverpool'}, {'95646': 'Up Liverpool'}),
    'CREWE': ({'94534': 'Down Chester', '91819': 'Up Chester', '273459': 'Down Manchester',
               '353513': 'Up Manchester', '353514': 'Manchester loop', '305134': 'EMU siding'},
              {'287421': 'Potteries', '91924': 'South Yard', '297598': 'South yard siding', '92608': 'DRS siding',
               '303300': 'Carriage shed 1', '303314': 'Carriage shed 2'}),
    'STAFFRD': ({}, {'164544': 'Down slow · WCML', '130364': 'Up slow · WCML',
                     '164541': 'Down fast · WCML', '130365': 'Up fast · WCML'}),
    'BSBYJN': ({'135142': 'Down Wellington', '273568': 'Up Wellington'}, {'307209':'Down Grand Junction', '356860':'Up Grand Junction','286748':'Oxley chord'}),
    'WVRMPTN': ({}, {'357637': 'Down branch'}),
    'BHAMNWS': ({'336043': 'Five Ways · Up', '158647': 'Five Ways · Down'},
                {'163990': 'Up Derby', '357044': 'Down Derby'}),
    'STECHFD': ({'158902': 'From Aston', '158920': 'To Aston'}, {}),
}
